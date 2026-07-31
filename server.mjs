import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL(".", import.meta.url));
const PUBLIC_DIR = join(ROOT, "public");
const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const MAX_REQUEST_BYTES = 15 * 1024 * 1024;
const MODEL = "qwen-audio-3.0-asr-flash";
const DEFAULT_BASE_URL =
  "https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation";

const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

export function parseEnv(text) {
  const values = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const separator = trimmed.indexOf("=");
    if (separator < 1) continue;
    const key = trimmed.slice(0, separator).trim();
    const raw = trimmed.slice(separator + 1).trim();
    values[key] = raw.replace(/^(['"])(.*)\1$/, "$2");
  }
  return values;
}

async function loadEnv() {
  try {
    const local = parseEnv(await readFile(join(ROOT, ".env"), "utf8"));
    for (const [key, value] of Object.entries(local)) {
      if (process.env[key] === undefined) process.env[key] = value;
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

export function parseVocabulary(value) {
  const entries = String(value || "")
    .split(/[\n,]/)
    .map((word) => word.trim())
    .filter(Boolean)
    .slice(0, 50);
  return Object.fromEntries(entries.map((word) => [word, 5]));
}

export function audioBytesFromDataUri(dataUri) {
  if (typeof dataUri !== "string") return 0;
  const comma = dataUri.indexOf(",");
  if (comma === -1) return 0;
  return Buffer.byteLength(dataUri.slice(comma + 1), "base64");
}

export function buildProviderPayload({ dataUri, format, languageHints, hotwords }) {
  const parameters = { format };
  const hints = Array.isArray(languageHints)
    ? languageHints.filter(Boolean).slice(0, 4)
    : [];
  if (hints.length) parameters.language_hints = hints;

  const vocabulary = parseVocabulary(hotwords);
  if (Object.keys(vocabulary).length) parameters.vocabulary = vocabulary;

  return {
    model: MODEL,
    input: {
      messages: [
        {
          role: "user",
          content: [
            {
              type: "input_audio",
              input_audio: { data: dataUri },
            },
          ],
        },
      ],
    },
    parameters,
  };
}

export function normalizeProviderResponse(provider) {
  const output = provider?.output?.output ?? provider?.output ?? {};
  const sentence = output.sentence ?? null;
  return {
    text: output.text ?? sentence?.text ?? "",
    sentence,
    usage: provider?.usage ?? provider?.output?.usage ?? null,
    requestId: provider?.request_id ?? provider?.requestId ?? null,
    raw: provider,
  };
}

function sendJson(response, status, value) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(value));
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_REQUEST_BYTES) {
        reject(Object.assign(new Error("Request exceeds 15 MB."), { status: 413 }));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(Object.assign(new Error("Invalid JSON request."), { status: 400 }));
      }
    });
    request.on("error", reject);
  });
}

async function handleTranscription(request, response) {
  const apiKey = process.env.DASHSCOPE_API_KEY?.trim();
  if (!apiKey) {
    sendJson(response, 503, {
      error: "DASHSCOPE_API_KEY is not configured. Add it to .env and restart the server.",
    });
    return;
  }

  const body = await readJson(request);
  const { dataUri, format = "wav", languageHints = [], hotwords = "" } = body;
  if (!/^data:audio\/[a-z0-9.+-]+;base64,/i.test(dataUri || "")) {
    sendJson(response, 400, { error: "Audio must be a Base64 audio data URI." });
    return;
  }
  if (!new Set(["wav", "mp3", "opus"]).has(format)) {
    sendJson(response, 400, { error: "Supported formats are WAV, MP3, and OPUS." });
    return;
  }
  if (audioBytesFromDataUri(dataUri) > MAX_AUDIO_BYTES) {
    sendJson(response, 413, { error: "Audio exceeds the 10 MB model limit." });
    return;
  }

  const providerResponse = await fetch(
    process.env.DASHSCOPE_BASE_URL?.trim() || DEFAULT_BASE_URL,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "X-DashScope-SSE": "disable",
      },
      body: JSON.stringify(
        buildProviderPayload({ dataUri, format, languageHints, hotwords }),
      ),
    },
  );

  const provider = await providerResponse.json().catch(() => ({}));
  if (!providerResponse.ok || provider.code) {
    const message = provider.message || provider.error?.message || "Alibaba Model Studio request failed.";
    sendJson(response, providerResponse.status || 502, {
      error: message,
      code: provider.code ?? null,
      requestId: provider.request_id ?? null,
    });
    return;
  }

  sendJson(response, 200, normalizeProviderResponse(provider));
}

async function serveStatic(request, response) {
  const requested = new URL(request.url, "http://localhost").pathname;
  const relative = requested === "/" ? "index.html" : requested.slice(1);
  const safePath = normalize(relative).replace(/^(\.\.(\/|\\|$))+/, "");
  const filePath = join(PUBLIC_DIR, safePath);

  try {
    const file = await readFile(filePath);
    response.writeHead(200, {
      "Content-Type": MIME_TYPES[extname(filePath)] || "application/octet-stream",
    });
    response.end(file);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "EISDIR") {
      response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      response.end("Not found");
      return;
    }
    throw error;
  }
}

export function createAppServer() {
  return createServer(async (request, response) => {
    try {
      if (request.method === "GET" && request.url === "/api/config") {
        sendJson(response, 200, {
          configured: Boolean(process.env.DASHSCOPE_API_KEY?.trim()),
          model: MODEL,
          region: "China (Beijing)",
        });
        return;
      }
      if (request.method === "POST" && request.url === "/api/transcribe") {
        await handleTranscription(request, response);
        return;
      }
      if (request.method === "GET" || request.method === "HEAD") {
        await serveStatic(request, response);
        return;
      }
      sendJson(response, 405, { error: "Method not allowed." });
    } catch (error) {
      if (!response.headersSent) {
        sendJson(response, error.status || 500, { error: error.message || "Unexpected server error." });
      } else {
        response.end();
      }
    }
  });
}

await loadEnv();

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT) || 4173;
  createAppServer().listen(port, "127.0.0.1", () => {
    console.log(`Qwen Audio ASR Tester: http://127.0.0.1:${port}`);
  });
}
