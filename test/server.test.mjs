import test from "node:test";
import assert from "node:assert/strict";
import {
  audioBytesFromDataUri,
  buildProviderPayload,
  normalizeProviderResponse,
  parseEnv,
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
