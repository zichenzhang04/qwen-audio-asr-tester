import test from "node:test";
import assert from "node:assert/strict";
import {
  audioBytesFromDataUri,
  buildFiletransPayload,
  buildLiveTask,
  buildProviderPayload,
  deriveProviderUrls,
  findTranscriptionUrl,
  MODELS,
  normalizeFiletransResult,
  normalizeProviderResponse,
  parseEnv,
  parseSseBlock,
  parseVocabulary,
} from "../server.mjs";

test("parseEnv reads unquoted and quoted values", () => {
  assert.deepEqual(parseEnv("A=one\nB=\"two\"\n# ignored\n"), {
    A: "one",
    B: "two",
  });
});

test("parseVocabulary trims, deduplicates, and weights hotwords", () => {
  assert.deepEqual(parseVocabulary("Qwen, Alibaba Cloud\nQwen"), {
    Qwen: 5,
    "Alibaba Cloud": 5,
  });
});

test("buildProviderPayload caps language hints and includes vocabulary", () => {
  const payload = buildProviderPayload({
    dataUri: "data:audio/wav;base64,AAAA",
    format: "wav",
    languageHints: ["zh", "en", "ja", "ko", "fr"],
    hotwords: "Qwen",
  });

  assert.equal(payload.model, "qwen-audio-3.0-asr-flash");
  assert.deepEqual(payload.parameters.language_hints, ["zh", "en", "ja", "ko"]);
  assert.deepEqual(payload.parameters.vocabulary, { Qwen: 5 });
});

test("audioBytesFromDataUri returns decoded size", () => {
  assert.equal(audioBytesFromDataUri("data:audio/wav;base64,SGVsbG8="), 5);
});

test("normalizeProviderResponse supports the documented response", () => {
  const normalized = normalizeProviderResponse({
    output: { text: "Hello", sentence: { text: "Hello", words: [] } },
    usage: { duration: 1 },
    request_id: "request-1",
  });
  assert.equal(normalized.text, "Hello");
  assert.equal(normalized.requestId, "request-1");
});

test("normalizeProviderResponse supports the nested response variant", () => {
  const normalized = normalizeProviderResponse({
    output: { output: { text: "Nested" } },
  });
  assert.equal(normalized.text, "Nested");
});

test("exposes the three exact Qwen Audio 3 ASR model names", () => {
  assert.deepEqual(MODELS, {
    short: "qwen-audio-3.0-asr-flash",
    live: "qwen-audio-3.0-asr-flash-streaming",
    long: "qwen-audio-3.0-asr-flash-filetrans",
  });
});

test("buildLiveTask creates a duplex 16 kHz PCM recognition task", () => {
  const task = buildLiveTask({
    taskId: "task-1",
    languageHints: ["zh", "en", "ja", "ko", "fr"],
    hotwords: "Qwen",
  });
  assert.equal(task.header.action, "run-task");
  assert.equal(task.header.streaming, "duplex");
  assert.equal(task.payload.model, MODELS.live);
  assert.equal(task.payload.parameters.format, "pcm");
  assert.equal(task.payload.parameters.sample_rate, 16000);
  assert.deepEqual(task.payload.parameters.language_hints, ["zh", "en", "ja", "ko"]);
  assert.deepEqual(task.payload.parameters.vocabulary, { Qwen: 5 });
});

test("buildFiletransPayload enables speaker diarization when requested", () => {
  const payload = buildFiletransPayload({
    fileUrl: "oss://example/audio.wav",
    languageHints: ["en"],
    diarizationEnabled: true,
  });
  assert.equal(payload.model, MODELS.long);
  assert.deepEqual(payload.input.file_urls, ["oss://example/audio.wav"]);
  assert.equal(payload.parameters.diarization_enabled, true);
});

test("deriveProviderUrls preserves a workspace origin", () => {
  assert.deepEqual(
    deriveProviderUrls("https://workspace.cn-beijing.maas.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation"),
    {
      short: "https://workspace.cn-beijing.maas.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation",
      live: "wss://workspace.cn-beijing.maas.aliyuncs.com/api-ws/v1/inference",
      filetrans: "https://workspace.cn-beijing.maas.aliyuncs.com/api/v1/services/audio/asr/transcription",
      tasks: "https://workspace.cn-beijing.maas.aliyuncs.com/api/v1/tasks",
    },
  );
});

test("findTranscriptionUrl supports both documented completion shapes", () => {
  assert.equal(
    findTranscriptionUrl({ output: { result: { transcription_url: "https://one" } } }),
    "https://one",
  );
  assert.equal(
    findTranscriptionUrl({ output: { results: [{ transcription_url: "https://two" }] } }),
    "https://two",
  );
});

test("normalizeFiletransResult flattens sentence text", () => {
  const normalized = normalizeFiletransResult({
    transcripts: [{ text: "Hello world", sentences: [{ text: "Hello" }, { text: "world" }] }],
  });
  assert.equal(normalized.text, "Hello world");
  assert.equal(normalized.transcripts.length, 1);
});

test("parseSseBlock combines data lines and ignores done markers", () => {
  assert.deepEqual(parseSseBlock('event: result\ndata: {"output":\ndata: {"text":"Hi"}}'), {
    output: { text: "Hi" },
  });
  assert.equal(parseSseBlock("data: [DONE]"), null);
});
