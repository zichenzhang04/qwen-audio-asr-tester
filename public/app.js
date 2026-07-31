const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const MAX_RECORD_SECONDS = 5 * 60;

const LANGUAGES = [
  ["en", "English"], ["zh", "Chinese"], ["ja", "Japanese"], ["ko", "Korean"],
  ["es", "Spanish"], ["fr", "French"], ["de", "German"], ["it", "Italian"],
  ["pt", "Portuguese"], ["ar", "Arabic"], ["hi", "Hindi"], ["vi", "Vietnamese"],
  ["th", "Thai"], ["id", "Indonesian"], ["ms", "Malay"], ["ru", "Russian"],
];

const elements = {
  audioPlayer: document.querySelector("#audio-player"),
  clearFile: document.querySelector("#clear-file"),
  copyJson: document.querySelector("#copy-json"),
  dropZone: document.querySelector("#drop-zone"),
  emptyState: document.querySelector("#empty-state"),
  errorMessage: document.querySelector("#error-message"),
  expandResult: document.querySelector("#expand-result"),
  fileInput: document.querySelector("#file-input"),
  fileMeta: document.querySelector("#file-meta"),
  fileName: document.querySelector("#file-name"),
  fileSummary: document.querySelector("#file-summary"),
  footerSpinner: document.querySelector("#footer-spinner"),
  footerStatus: document.querySelector("#footer-status"),
  hotwordCount: document.querySelector("#hotword-count"),
  hotwords: document.querySelector("#hotwords"),
  jsonView: document.querySelector("#json-view"),
  keyStatus: document.querySelector("#key-status"),
  languageChips: document.querySelector("#language-chips"),
  languageMenu: document.querySelector("#language-menu"),
  languagePlaceholder: document.querySelector("#language-placeholder"),
  languageTrigger: document.querySelector("#language-trigger"),
  readyStatus: document.querySelector("#ready-status"),
  recordButton: document.querySelector("#record-button"),
  recordIcon: document.querySelector("#record-icon"),
  recordRow: document.querySelector(".record-row"),
  recordTime: document.querySelector("#record-time"),
  resultContent: document.querySelector("#result-content"),
  resultPanel: document.querySelector("#result-panel"),
  sentencesView: document.querySelector("#sentences-view"),
  transcriptText: document.querySelector("#transcript-text"),
  transcribeButton: document.querySelector("#transcribe-button"),
  wordsView: document.querySelector("#words-view"),
};

let selectedAudio = null;
let selectedAudioUrl = null;
let selectedLanguages = new Set(["en", "zh", "ja", "ko"]);
let latestResult = null;
let recorder = null;

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 ** 2).toFixed(2)} MB`;
}

function formatTime(milliseconds) {
  if (!Number.isFinite(milliseconds)) return "—";
  const totalSeconds = milliseconds / 1000;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = (totalSeconds % 60).toFixed(2).padStart(5, "0");
  return `${String(minutes).padStart(2, "0")}:${seconds}`;
}

function formatClock(seconds) {
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function detectFormat(file) {
  const extension = file.name.split(".").pop()?.toLowerCase();
  if (extension === "wav" || file.type.includes("wav")) return "wav";
  if (extension === "mp3" || file.type === "audio/mpeg") return "mp3";
  if (extension === "opus" || file.type.includes("opus")) return "opus";
  return null;
}

function showError(message) {
  elements.errorMessage.textContent = message;
  elements.errorMessage.classList.remove("hidden");
}

function clearError() {
  elements.errorMessage.textContent = "";
  elements.errorMessage.classList.add("hidden");
}

function setBusy(busy) {
  elements.transcribeButton.disabled = busy || !selectedAudio;
  elements.transcribeButton.classList.toggle("loading", busy);
  elements.transcribeButton.querySelector("span").textContent = busy ? "Transcribing…" : "Transcribe";
  elements.footerSpinner.classList.toggle("active", busy);
  elements.readyStatus.textContent = busy ? "Working" : "Ready";
  elements.footerStatus.textContent = busy ? "Sending audio to Qwen Audio 3.0…" : latestResult ? "Transcription complete" : "Ready to transcribe";
}

function updateSelectedAudio(file, label = file.name) {
  clearError();
  if (file.size > MAX_AUDIO_BYTES) {
    showError("That file exceeds the 10 MB limit.");
    return;
  }
  const format = detectFormat(file);
  if (!format) {
    showError("Choose a WAV, MP3, or OPUS audio file.");
    return;
  }

  if (selectedAudioUrl) URL.revokeObjectURL(selectedAudioUrl);
  selectedAudio = { file, format };
  selectedAudioUrl = URL.createObjectURL(file);
  elements.audioPlayer.src = selectedAudioUrl;
  elements.fileName.textContent = label;
  elements.fileMeta.textContent = `${format.toUpperCase()} · ${formatBytes(file.size)}`;
  elements.fileSummary.classList.remove("hidden");
  elements.dropZone.classList.add("hidden");
  elements.transcribeButton.disabled = false;
  latestResult = null;
  renderEmptyResult();
}

function clearSelectedAudio() {
  if (selectedAudioUrl) URL.revokeObjectURL(selectedAudioUrl);
  selectedAudio = null;
  selectedAudioUrl = null;
  elements.fileInput.value = "";
  elements.audioPlayer.removeAttribute("src");
  elements.fileSummary.classList.add("hidden");
  elements.dropZone.classList.remove("hidden");
  elements.transcribeButton.disabled = true;
  renderEmptyResult();
}

function renderLanguages() {
  elements.languageMenu.innerHTML = LANGUAGES.map(([code, name]) => {
    const selected = selectedLanguages.has(code);
    return `<button class="language-option${selected ? " selected" : ""}" type="button" role="option" aria-selected="${selected}" data-language="${code}"><span>${name}</span><code>${code}</code></button>`;
  }).join("");

  elements.languageChips.innerHTML = LANGUAGES
    .filter(([code]) => selectedLanguages.has(code))
    .map(([code, name]) => `<button class="language-chip" type="button" data-remove-language="${code}">${name}<span aria-hidden="true">×</span></button>`)
    .join("");
  elements.languagePlaceholder.textContent = selectedLanguages.size
    ? `${selectedLanguages.size} language hint${selectedLanguages.size === 1 ? "" : "s"} selected`
    : "Auto-detect language";
}

function toggleLanguage(code) {
  if (selectedLanguages.has(code)) {
    selectedLanguages.delete(code);
  } else if (selectedLanguages.size < 4) {
    selectedLanguages.add(code);
  } else {
    showError("You can select up to four language hints.");
  }
  renderLanguages();
}

function fileToDataUri(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("Could not read the audio file."));
    reader.readAsDataURL(file);
  });
}

function encodeWav(chunks, sampleRate) {
  const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const samples = new Float32Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    samples.set(chunk, offset);
    offset += chunk.length;
  }

  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeText = (position, text) => {
    for (let index = 0; index < text.length; index += 1) view.setUint8(position + index, text.charCodeAt(index));
  };
  writeText(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeText(8, "WAVE");
  writeText(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeText(36, "data");
  view.setUint32(40, samples.length * 2, true);

  let position = 44;
  for (const sample of samples) {
    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(position, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    position += 2;
  }
  return new Blob([buffer], { type: "audio/wav" });
}

async function startRecording() {
  clearError();
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const context = new AudioContext();
  const source = context.createMediaStreamSource(stream);
  const processor = context.createScriptProcessor(4096, 1, 1);
  const silentGain = context.createGain();
  silentGain.gain.value = 0;
  const chunks = [];
  processor.onaudioprocess = (event) => chunks.push(new Float32Array(event.inputBuffer.getChannelData(0)));
  source.connect(processor);
  processor.connect(silentGain);
  silentGain.connect(context.destination);

  const startedAt = Date.now();
  const timer = window.setInterval(() => {
    const elapsed = Math.min(MAX_RECORD_SECONDS, Math.floor((Date.now() - startedAt) / 1000));
    elements.recordTime.textContent = `${formatClock(elapsed)} / 05:00`;
    if (elapsed >= MAX_RECORD_SECONDS) stopRecording();
  }, 250);

  recorder = { stream, context, source, processor, silentGain, chunks, timer, startedAt };
  elements.recordButton.textContent = "Stop recording";
  elements.recordIcon.classList.add("active");
  elements.recordRow.classList.add("recording");
}

async function stopRecording() {
  if (!recorder) return;
  const active = recorder;
  recorder = null;
  window.clearInterval(active.timer);
  active.processor.disconnect();
  active.source.disconnect();
  active.silentGain.disconnect();
  active.stream.getTracks().forEach((track) => track.stop());
  const sampleRate = active.context.sampleRate;
  await active.context.close();

  const wav = encodeWav(active.chunks, sampleRate);
  const seconds = Math.min(MAX_RECORD_SECONDS, Math.max(1, Math.floor((Date.now() - active.startedAt) / 1000)));
  const file = new File([wav], `recording-${new Date().toISOString().replaceAll(":", "-")}.wav`, { type: "audio/wav" });
  updateSelectedAudio(file, `Microphone recording · ${formatClock(seconds)}`);
  elements.recordButton.textContent = "Start recording";
  elements.recordIcon.classList.remove("active");
  elements.recordRow.classList.remove("recording");
}

function getSentences(result) {
  const direct = result?.sentence ? [result.sentence] : [];
  const transcripts = result?.raw?.transcripts ?? result?.raw?.output?.transcripts ?? [];
  const nested = transcripts.flatMap((transcript) => transcript.sentences ?? []);
  return nested.length ? nested : direct;
}

function tableMarkup(headers, rows, emptyLabel) {
  if (!rows.length) return `<div class="empty-row">${emptyLabel}</div>`;
  return `<table><thead><tr>${headers.map((header) => `<th>${header}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table>`;
}

function renderResult(result) {
  latestResult = result;
  elements.emptyState.classList.add("hidden");
  elements.resultContent.classList.remove("hidden");
  elements.transcriptText.textContent = result.text || "No speech was detected.";
  elements.copyJson.disabled = false;

  const sentences = getSentences(result);
  elements.sentencesView.innerHTML = tableMarkup(
    ["#", "Start", "End", "Text"],
    sentences.map((sentence, index) => `<tr><td>${sentence.sentence_id ?? index + 1}</td><td>${formatTime(sentence.begin_time)}</td><td>${formatTime(sentence.end_time)}</td><td>${escapeHtml(sentence.text)}</td></tr>`),
    "No sentence timestamps returned.",
  );

  const words = sentences.flatMap((sentence) => sentence.words ?? []);
  elements.wordsView.innerHTML = tableMarkup(
    ["#", "Start", "End", "Word"],
    words.map((word, index) => `<tr><td>${index + 1}</td><td>${formatTime(word.begin_time)}</td><td>${formatTime(word.end_time)}</td><td>${escapeHtml(`${word.text ?? ""}${word.punctuation ?? ""}`)}</td></tr>`),
    "No word timestamps returned.",
  );
  elements.jsonView.textContent = JSON.stringify(result.raw, null, 2);
}

function renderEmptyResult() {
  latestResult = null;
  elements.emptyState.classList.remove("hidden");
  elements.resultContent.classList.add("hidden");
  elements.copyJson.disabled = true;
  elements.sentencesView.innerHTML = '<div class="empty-row">No results yet.</div>';
  elements.wordsView.innerHTML = '<div class="empty-row">No results yet.</div>';
  elements.jsonView.textContent = "";
  elements.footerStatus.textContent = "Ready to transcribe";
}

async function transcribe() {
  if (!selectedAudio) return;
  clearError();
  setBusy(true);
  try {
    const dataUri = await fileToDataUri(selectedAudio.file);
    const response = await fetch("/api/transcribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        dataUri,
        format: selectedAudio.format,
        languageHints: [...selectedLanguages],
        hotwords: elements.hotwords.value,
      }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Transcription failed.");
    renderResult(result);
  } catch (error) {
    showError(error.message);
    elements.footerStatus.textContent = "Transcription failed";
  } finally {
    setBusy(false);
  }
}

async function loadConfig() {
  try {
    const response = await fetch("/api/config");
    const config = await response.json();
    elements.keyStatus.classList.remove("pending");
    elements.keyStatus.classList.toggle("missing", !config.configured);
    elements.keyStatus.childNodes[elements.keyStatus.childNodes.length - 1].textContent = config.configured
      ? " API key configured"
      : " API key missing";
  } catch {
    elements.keyStatus.classList.remove("pending");
    elements.keyStatus.classList.add("missing");
    elements.keyStatus.childNodes[elements.keyStatus.childNodes.length - 1].textContent = " Server unavailable";
  }
}

elements.fileInput.addEventListener("change", () => {
  const [file] = elements.fileInput.files;
  if (file) updateSelectedAudio(file);
});
elements.clearFile.addEventListener("click", clearSelectedAudio);
elements.dropZone.addEventListener("dragover", (event) => { event.preventDefault(); elements.dropZone.classList.add("dragging"); });
elements.dropZone.addEventListener("dragleave", () => elements.dropZone.classList.remove("dragging"));
elements.dropZone.addEventListener("drop", (event) => {
  event.preventDefault();
  elements.dropZone.classList.remove("dragging");
  const [file] = event.dataTransfer.files;
  if (file) updateSelectedAudio(file);
});
elements.recordButton.addEventListener("click", async () => {
  try {
    if (recorder) await stopRecording(); else await startRecording();
  } catch (error) {
    showError(error.name === "NotAllowedError" ? "Microphone access was not allowed." : error.message);
  }
});
elements.languageTrigger.addEventListener("click", () => {
  const isOpen = !elements.languageMenu.classList.contains("hidden");
  elements.languageMenu.classList.toggle("hidden", isOpen);
  elements.languageTrigger.setAttribute("aria-expanded", String(!isOpen));
});
elements.languageMenu.addEventListener("click", (event) => {
  const option = event.target.closest("[data-language]");
  if (option) toggleLanguage(option.dataset.language);
});
elements.languageChips.addEventListener("click", (event) => {
  const chip = event.target.closest("[data-remove-language]");
  if (chip) toggleLanguage(chip.dataset.removeLanguage);
});
document.addEventListener("click", (event) => {
  if (!event.target.closest(".language-field")) {
    elements.languageMenu.classList.add("hidden");
    elements.languageTrigger.setAttribute("aria-expanded", "false");
  }
});
elements.hotwords.addEventListener("input", () => { elements.hotwordCount.textContent = `${elements.hotwords.value.length} / 500`; });
elements.transcribeButton.addEventListener("click", transcribe);
elements.copyJson.addEventListener("click", async () => {
  if (!latestResult) return;
  await navigator.clipboard.writeText(JSON.stringify(latestResult.raw, null, 2));
  elements.copyJson.textContent = "Copied";
  window.setTimeout(() => { elements.copyJson.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M8 8h10v12H8zM5 16H4V4h10v1" /></svg>Copy JSON'; }, 1400);
});
elements.expandResult.addEventListener("click", () => elements.resultPanel.classList.toggle("expanded"));
document.querySelectorAll(".tab").forEach((tab) => tab.addEventListener("click", () => {
  document.querySelectorAll(".tab").forEach((item) => {
    const active = item === tab;
    item.classList.toggle("active", active);
    item.setAttribute("aria-selected", String(active));
  });
  document.querySelectorAll(".tab-view").forEach((view) => view.classList.remove("active"));
  document.querySelector(`#${tab.dataset.tab}-view`).classList.add("active");
}));

renderLanguages();
renderEmptyResult();
loadConfig();
