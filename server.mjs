import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import WebSocket, { WebSocketServer } from "ws";

const ROOT = fileURLToPath(new URL(".", import.meta.url));
const PUBLIC_DIR = join(ROOT, "public");
const MAX_SHORT_AUDIO_BYTES = 10 * 1024 * 1024;
const MAX_REQUEST_BYTES = 15 * 1024 * 1024;
const SHORT_MODEL = "qwen-audio-3.0-asr-flash";
const LIVE_MODEL = "qwen-audio-3.0-asr-flash-streaming";
const FILETRANS_MODEL = "qwen-audio-3.0-asr-flash-filetrans";
const DEFAULT_BASE_URL =
  "https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation";
const DEFAULT_UPLOADS_URL = "https://dashscope.aliyuncs.com/api/v1/uploads";

const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

export const MODELS = {
  short: SHORT_MODEL,
  live: LIVE_MODEL,
  long: FILETRANS_MODEL,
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

function cleanHints(languageHints) {
  return Array.isArray(languageHints)
    ? languageHints.filter(Boolean).slice(0, 4)
    : [];
}

function addAccuracyParameters(parameters, languageHints, hotwords) {
  const hints = cleanHints(languageHints);
  if (hints.length) parameters.language_hints = hints;
  const vocabulary = parseVocabulary(hotwords);
  if (Object.keys(vocabulary).length) parameters.vocabulary = vocabulary;
  return parameters;
}

export function buildShortPayload({ dataUri, format, languageHints, hotwords }) {
  return {
    model: SHORT_MODEL,
    input: {
      messages: [
        {
          role: "user",
          content: [{ type: "input_audio", input_audio: { data: dataUri } }],
        },
      ],
    },
    parameters: addAccuracyParameters({ format }, languageHints, hotwords),
  };
}

export const buildProviderPayload = buildShortPayload;

export function buildLiveTask({ taskId, languageHints, hotwords }) {
  return {
    header: {
      action: "run-task",
      task_id: taskId,
      streaming: "duplex",
    },
    payload: {
      task_group: "audio",
      task: "asr",
      function: "recognition",
      model: LIVE_MODEL,
      parameters: addAccuracyParameters(
        { format: "pcm", sample_rate: 16000 },
        languageHints,
        hotwords,
      ),
      input: {},
    },
  };
}

export function buildFiletransPayload({
  fileUrl,
  languageHints,
  hotwords,
  diarizationEnabled,
}) {
  const parameters = addAccuracyParameters(
    { channel_id: [0] },
    languageHints,
    hotwords,
  );
  if (diarizationEnabled) parameters.diarization_enabled = true;
  return {
    model: FILETRANS_MODEL,
    input: { file_urls: [fileUrl] },
    parameters,
  };
}

export function deriveProviderUrls(baseUrl = DEFAULT_BASE_URL) {
  const url = new URL(baseUrl);
  const origin = url.origin;
  return {
    short: baseUrl,
    live: origin.replace(/^http/, "ws") + "/api-ws/v1/inference",
    filetrans: origin + "/api/v1/services/audio/asr/transcription",
    tasks: origin + "/api/v1/tasks",
  };
}

export function normalizeProviderResponse(provider) {
  const output = provider?.output?.output ?? provider?.output ?? {};
  const sentence = output.sentence ?? null;
  const choice = output.choices?.[0] ?? provider?.choices?.[0] ?? null;
  const choiceText =
    choice?.delta?.content ??
    choice?.message?.content ??
    choice?.text ??
    "";
  return {
    text: output.text ?? sentence?.text ?? choiceText ?? "",
    sentence,
    usage: provider?.usage ?? provider?.output?.usage ?? null,
    requestId: provider?.request_id ?? provider?.requestId ?? null,
    raw: provider,
  };
}

export function normalizeFiletransResult(provider) {
  const transcripts =
    provider?.transcripts ??
    provider?.output?.transcripts ??
    provider?.result?.transcripts ??
    [];
  const sentences = transcripts.flatMap((item) => item.sentences ?? []);
  const text =
    transcripts.map((item) => item.text).filter(Boolean).join("\n") ||
    sentences.map((item) => item.text).filter(Boolean).join(" ");
  return {
    text,
    transcripts,
    sentence: null,
    usage: provider?.usage ?? null,
    requestId: provider?.request_id ?? null,
    raw: provider,
  };
}

export function findTranscriptionUrl(taskResponse) {
  const output = taskResponse?.output ?? {};
  return (
    output?.result?.transcription_url ??
    output?.results?.find((item) => item.transcription_url)?.transcription_url ??
    null
  );
}

export function parseSseBlock(block) {
  const data = block
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trim())
    .join("\n");
  if (!data || data === "[DONE]") return null;
  try {
    return JSON.parse(data);
  } catch {
    return null;
  }
}

function sendJson(response, status, value) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(value));
}

function requireApiKey(response) {
  const apiKey = process.env.DASHSCOPE_API_KEY?.trim();
  if (!apiKey) {
    sendJson(response, 503, {
      error: "DASHSCOPE_API_KEY is not configured. Add it to .env and restart the server.",
    });
    return null;
  }
  return apiKey;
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

function validateShortInput(body, response) {
  const { dataUri, format = "wav" } = body;
  if (!/^data:audio\/[a-z0-9.+-]+;base64,/i.test(dataUri || "")) {
    sendJson(response, 400, { error: "Audio must be a Base64 audio data URI." });
    return false;
  }
  if (!new Set(["wav", "mp3", "opus"]).has(format)) {
    sendJson(response, 400, { error: "Supported formats are WAV, MP3, and OPUS." });
    return false;
  }
  if (audioBytesFromDataUri(dataUri) > MAX_SHORT_AUDIO_BYTES) {
    sendJson(response, 413, { error: "Audio exceeds the 10 MB model limit." });
    return false;
  }
  return true;
}

async function callShortProvider(body, apiKey, streaming) {
  const urls = deriveProviderUrls(
    process.env.DASHSCOPE_BASE_URL?.trim() || DEFAULT_BASE_URL,
  );
  return fetch(urls.short, {
    method: "POST",
    headers: {
      Authorization: "Bearer " + apiKey,
      "Content-Type": "application/json",
      "X-DashScope-SSE": streaming ? "enable" : "disable",
    },
    body: JSON.stringify(buildShortPayload(body)),
  });
}

async function handleTranscription(request, response) {
  const apiKey = requireApiKey(response);
  if (!apiKey) return;
  const body = await readJson(request);
  if (!validateShortInput(body, response)) return;
  const providerResponse = await callShortProvider(body, apiKey, false);
  const provider = await providerResponse.json().catch(() => ({}));
  if (!providerResponse.ok || provider.code) {
    sendJson(response, providerResponse.status || 502, {
      error:
        provider.message ||
        provider.error?.message ||
        "Alibaba Model Studio request failed.",
      code: provider.code ?? null,
      requestId: provider.request_id ?? null,
    });
    return;
  }
  sendJson(response, 200, normalizeProviderResponse(provider));
}

async function handleStreamingTranscription(request, response) {
  const apiKey = requireApiKey(response);
  if (!apiKey) return;
  const body = await readJson(request);
  if (!validateShortInput(body, response)) return;
  const providerResponse = await callShortProvider(body, apiKey, true);
  if (!providerResponse.ok || !providerResponse.body) {
    const error = await providerResponse.json().catch(() => ({}));
    sendJson(response, providerResponse.status || 502, {
      error: error.message || "Alibaba Model Studio streaming request failed.",
      code: error.code ?? null,
    });
    return;
  }

  response.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-store",
    Connection: "keep-alive",
  });

  if (!providerResponse.headers.get("content-type")?.includes("text/event-stream")) {
    const provider = await providerResponse.json().catch(() => ({}));
    response.write("data: " + JSON.stringify(normalizeProviderResponse(provider)) + "\n\n");
    response.end("event: done\ndata: {}\n\n");
    return;
  }

  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of providerResponse.body) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || "";
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const provider = parseSseBlock(line);
      if (!provider) continue;
      if (provider.code) {
        response.write("event: error\ndata: " + JSON.stringify({
          error: provider.message || "Provider stream failed.",
          code: provider.code,
        }) + "\n\n");
        continue;
      }
      response.write("data: " + JSON.stringify(normalizeProviderResponse(provider)) + "\n\n");
    }
  }
  const finalProvider = buffer.startsWith("data:") ? parseSseBlock(buffer) : null;
  if (finalProvider) {
    response.write("data: " + JSON.stringify(normalizeProviderResponse(finalProvider)) + "\n\n");
  }
  response.end("event: done\ndata: {}\n\n");
}

async function handleUploadPolicy(request, response) {
  const apiKey = requireApiKey(response);
  if (!apiKey) return;
  const uploadsUrl = new URL(
    process.env.DASHSCOPE_UPLOADS_URL?.trim() || DEFAULT_UPLOADS_URL,
  );
  uploadsUrl.searchParams.set("action", "getPolicy");
  uploadsUrl.searchParams.set("model", FILETRANS_MODEL);
  const providerResponse = await fetch(uploadsUrl, {
    headers: {
      Authorization: "Bearer " + apiKey,
      "Content-Type": "application/json",
    },
  });
  const provider = await providerResponse.json().catch(() => ({}));
  if (!providerResponse.ok || !provider.data) {
    sendJson(response, providerResponse.status || 502, {
      error: provider.message || "Could not get temporary upload credentials.",
      code: provider.code ?? null,
    });
    return;
  }
  sendJson(response, 200, {
    ...provider.data,
    model: FILETRANS_MODEL,
    expiresInHours: 48,
  });
}

async function handleFiletransStart(request, response) {
  const apiKey = requireApiKey(response);
  if (!apiKey) return;
  const body = await readJson(request);
  if (!/^(https?:\/\/|oss:\/\/)/i.test(body.fileUrl || "")) {
    sendJson(response, 400, {
      error: "Provide an HTTP, HTTPS, or temporary oss:// file URL.",
    });
    return;
  }
  const urls = deriveProviderUrls(
    process.env.DASHSCOPE_BASE_URL?.trim() || DEFAULT_BASE_URL,
  );
  const providerResponse = await fetch(
    process.env.DASHSCOPE_FILETRANS_URL?.trim() || urls.filetrans,
    {
      method: "POST",
      headers: {
        Authorization: "Bearer " + apiKey,
        "Content-Type": "application/json",
        "X-DashScope-Async": "enable",
        "X-DashScope-OssResourceResolve": "enable",
      },
      body: JSON.stringify(buildFiletransPayload(body)),
    },
  );
  const provider = await providerResponse.json().catch(() => ({}));
  const output = provider.output ?? {};
  if (!providerResponse.ok || provider.code || !output.task_id) {
    sendJson(response, providerResponse.status || 502, {
      error: provider.message || "Could not start file transcription.",
      code: provider.code ?? null,
      requestId: provider.request_id ?? null,
    });
    return;
  }
  sendJson(response, 202, {
    taskId: output.task_id,
    status: output.task_status ?? "PENDING",
    requestId: provider.request_id ?? null,
  });
}

async function handleFiletransStatus(taskId, response) {
  const apiKey = requireApiKey(response);
  if (!apiKey) return;
  if (!/^[a-z0-9-]{8,}$/i.test(taskId)) {
    sendJson(response, 400, { error: "Invalid task ID." });
    return;
  }
  const urls = deriveProviderUrls(
    process.env.DASHSCOPE_BASE_URL?.trim() || DEFAULT_BASE_URL,
  );
  const taskBase = process.env.DASHSCOPE_TASKS_URL?.trim() || urls.tasks;
  const providerResponse = await fetch(taskBase + "/" + taskId, {
    headers: { Authorization: "Bearer " + apiKey },
  });
  const provider = await providerResponse.json().catch(() => ({}));
  const output = provider.output ?? {};
  if (!providerResponse.ok || provider.code || output.task_status === "FAILED") {
    sendJson(response, providerResponse.status || 502, {
      error:
        provider.message ||
        output.message ||
        output.code ||
        "File transcription failed.",
      code: provider.code ?? output.code ?? null,
      status: output.task_status ?? "FAILED",
    });
    return;
  }
  if (output.task_status !== "SUCCEEDED") {
    sendJson(response, 200, {
      taskId,
      status: output.task_status ?? "PENDING",
      raw: provider,
    });
    return;
  }
  const transcriptionUrl = findTranscriptionUrl(provider);
  if (!transcriptionUrl) {
    sendJson(response, 502, {
      error: "The completed task did not return a transcription URL.",
    });
    return;
  }
  const transcriptResponse = await fetch(transcriptionUrl);
  const transcript = await transcriptResponse.json().catch(() => ({}));
  if (!transcriptResponse.ok) {
    sendJson(response, 502, { error: "Could not download the transcription result." });
    return;
  }
  sendJson(response, 200, {
    taskId,
    status: "SUCCEEDED",
    result: normalizeFiletransResult(transcript),
    rawTask: provider,
  });
}

function sendSocket(socket, value) {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(value));
  }
}

function attachLiveProxy(server) {
  const socketServer = new WebSocketServer({ noServer: true });
  server.on("upgrade", (request, socket, head) => {
    const pathname = new URL(request.url, "http://localhost").pathname;
    if (pathname !== "/api/live") {
      socket.destroy();
      return;
    }
    socketServer.handleUpgrade(request, socket, head, (browserSocket) => {
      socketServer.emit("connection", browserSocket);
    });
  });

  socketServer.on("connection", (browserSocket) => {
    const apiKey = process.env.DASHSCOPE_API_KEY?.trim();
    if (!apiKey) {
      sendSocket(browserSocket, { type: "error", error: "API key is not configured." });
      browserSocket.close();
      return;
    }

    let providerSocket = null;
    let taskId = null;
    let taskStarted = false;

    browserSocket.on("message", (data, isBinary) => {
      if (isBinary) {
        if (taskStarted && providerSocket?.readyState === WebSocket.OPEN) {
          providerSocket.send(data, { binary: true });
        }
        return;
      }

      let message;
      try {
        message = JSON.parse(data.toString());
      } catch {
        sendSocket(browserSocket, { type: "error", error: "Invalid live-session message." });
        return;
      }

      if (message.type === "start" && !providerSocket) {
        taskId = randomUUID();
        const urls = deriveProviderUrls(
          process.env.DASHSCOPE_BASE_URL?.trim() || DEFAULT_BASE_URL,
        );
        providerSocket = new WebSocket(
          process.env.DASHSCOPE_WEBSOCKET_URL?.trim() || urls.live,
          { headers: { Authorization: "Bearer " + apiKey } },
        );
        providerSocket.on("open", () => {
          providerSocket.send(JSON.stringify(buildLiveTask({
            taskId,
            languageHints: message.languageHints,
            hotwords: message.hotwords,
          })));
        });
        providerSocket.on("message", (providerData, providerIsBinary) => {
          if (providerIsBinary) return;
          let event;
          try {
            event = JSON.parse(providerData.toString());
          } catch {
            return;
          }
          const eventName = event?.header?.event;
          if (eventName === "task-started") {
            taskStarted = true;
            sendSocket(browserSocket, { type: "ready", taskId });
          } else if (eventName === "result-generated") {
            const sentence = event?.payload?.output?.sentence ?? null;
            sendSocket(browserSocket, {
              type: "result",
              result: {
                text: sentence?.text ?? "",
                sentence,
                usage: event?.payload?.usage ?? null,
                requestId: taskId,
                raw: event,
              },
            });
          } else if (eventName === "task-finished") {
            sendSocket(browserSocket, { type: "finished", taskId });
            browserSocket.close();
          } else if (eventName === "task-failed") {
            sendSocket(browserSocket, {
              type: "error",
              error: event?.header?.error_message || "Live transcription failed.",
              code: event?.header?.error_code ?? null,
            });
            browserSocket.close();
          }
        });
        providerSocket.on("error", (error) => {
          sendSocket(browserSocket, {
            type: "error",
            error: error.message || "Could not connect to live transcription.",
          });
        });
        providerSocket.on("close", () => {
          if (browserSocket.readyState === WebSocket.OPEN && taskStarted) {
            sendSocket(browserSocket, { type: "finished", taskId });
            browserSocket.close();
          }
        });
      } else if (
        message.type === "finish" &&
        taskStarted &&
        providerSocket?.readyState === WebSocket.OPEN
      ) {
        providerSocket.send(JSON.stringify({
          header: { action: "finish-task", task_id: taskId, streaming: "duplex" },
          payload: { input: {} },
        }));
      }
    });

    browserSocket.on("close", () => {
      if (providerSocket?.readyState === WebSocket.OPEN) providerSocket.close();
    });
  });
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
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, "http://localhost");
      if (request.method === "GET" && url.pathname === "/api/config") {
        sendJson(response, 200, {
          configured: Boolean(process.env.DASHSCOPE_API_KEY?.trim()),
          models: MODELS,
          region: "China (Beijing)",
          localUploadLimitBytes: 1024 * 1024 * 1024,
        });
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/transcribe") {
        await handleTranscription(request, response);
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/transcribe/stream") {
        await handleStreamingTranscription(request, response);
        return;
      }
      if (request.method === "GET" && url.pathname === "/api/filetrans/upload-policy") {
        await handleUploadPolicy(request, response);
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/filetrans/start") {
        await handleFiletransStart(request, response);
        return;
      }
      const taskMatch = url.pathname.match(/^\/api\/filetrans\/tasks\/([^/]+)$/);
      if (request.method === "GET" && taskMatch) {
        await handleFiletransStatus(taskMatch[1], response);
        return;
      }
      if (request.method === "GET" || request.method === "HEAD") {
        await serveStatic(request, response);
        return;
      }
      sendJson(response, 405, { error: "Method not allowed." });
    } catch (error) {
      if (!response.headersSent) {
        sendJson(response, error.status || 500, {
          error: error.message || "Unexpected server error.",
        });
      } else {
        response.end();
      }
    }
  });
  attachLiveProxy(server);
  return server;
}

await loadEnv();

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT) || 4173;
  createAppServer().listen(port, "127.0.0.1", () => {
    console.log("Qwen Audio ASR Tester: http://127.0.0.1:" + port);
  });
}
