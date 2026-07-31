const MAX_SHORT_BYTES = 10 * 1024 * 1024;
const MAX_LONG_LOCAL_BYTES = 1024 * 1024 * 1024;

const elements = {
  modelName: document.querySelector("#model-name"),
  keyStatus: document.querySelector("#key-status"),
  modeButtons: [...document.querySelectorAll("[data-mode]")],
  modeSources: [...document.querySelectorAll(".mode-source")],
  sourcePanel: document.querySelector(".source-panel"),
  liveDevice: document.querySelector("#microphone-select"),
  liveStatus: document.querySelector("#ready-status"),
  liveClock: document.querySelector("#live-clock"),
  liveDot: document.querySelector("#live-session-strip .live-dot"),
  liveMicIcon: document.querySelector("#live-mic-icon"),
  liveSourceCard: document.querySelector(".live-source-card"),
  dropZone: document.querySelector("#short-drop-zone"),
  fileInput: document.querySelector("#short-file-input"),
  selectedFile: document.querySelector("#short-file-summary"),
  selectedFileName: document.querySelector("#short-file-name"),
  selectedFileMeta: document.querySelector("#short-file-meta"),
  clearFile: document.querySelector("#clear-short-file"),
  recordButton: document.querySelector("#record-button"),
  recordTimer: document.querySelector("#record-time"),
  recordIcon: document.querySelector("#record-icon"),
  recordRow: document.querySelector("#record-row"),
  longDropZone: document.querySelector("#long-drop-zone"),
  longFileInput: document.querySelector("#long-file-input"),
  longSelectedFile: document.querySelector("#long-file-summary"),
  longSelectedFileName: document.querySelector("#long-file-name"),
  longSelectedFileMeta: document.querySelector("#long-file-meta"),
  clearLongFile: document.querySelector("#clear-long-file"),
  longUrl: document.querySelector("#long-file-url"),
  longProgress: document.querySelector("#long-file-summary"),
  longProgressBar: document.querySelector("#upload-progress-bar"),
  longProgressText: document.querySelector("#upload-progress-label"),
  diarization: document.querySelector("#identify-speakers"),
  languageTrigger: document.querySelector("#language-trigger"),
  languageMenu: document.querySelector("#language-menu"),
  languagePlaceholder: document.querySelector("#language-placeholder"),
  languageChipsContainer: document.querySelector("#language-chips"),
  hotwords: document.querySelector("#hotwords"),
  primaryAction: document.querySelector("#primary-action"),
  actionLabel: document.querySelector("#primary-action span"),
  actionSpinner: document.querySelector("#footer-spinner"),
  footerStatus: document.querySelector("#footer-status"),
  resultEmpty: document.querySelector("#empty-state"),
  resultContent: document.querySelector("#result-content"),
  resultTitle: document.querySelector("#result-title"),
  resultMeta: null,
  audioPlayer: document.querySelector("#audio-player"),
  liveSessionStrip: document.querySelector("#live-session-strip"),
  liveSessionText: document.querySelector("#live-clock"),
  tabs: [...document.querySelectorAll("[data-tab]")],
  panels: [...document.querySelectorAll(".tab-view")],
  secondaryTab: document.querySelector("#secondary-tab"),
  transcriptText: document.querySelector("#transcript-text"),
  transcript: document.querySelector("#sentences-view"),
  secondary: document.querySelector("#secondary-view"),
  rawJson: document.querySelector("#json-view"),
  copyJson: document.querySelector("#copy-json"),
  errorMessage: document.querySelector("#error-message")
};

const FALLBACK_MODELS = {
  live: "qwen-audio-3.0-asr-flash-streaming",
  short: "qwen-audio-3.0-asr-flash",
  long: "qwen-audio-3.0-asr-flash-filetrans"
};

const state = {
  mode: "short",
  models: FALLBACK_MODELS,
  configured: false,
  shortFile: null,
  shortUrl: "",
  longFile: null,
  languages: new Set(["zh", "en"]),
  latestResult: null,
  results: {},
  busy: false,
  recording: null,
  live: null,
  liveSentences: new Map(),
  liveMessages: []
};

const LANGUAGES = [
  ["zh", "Chinese"],
  ["en", "English"],
  ["yue", "Cantonese"],
  ["ja", "Japanese"],
  ["ko", "Korean"],
  ["de", "German"],
  ["fr", "French"],
  ["es", "Spanish"],
  ["ru", "Russian"],
  ["ar", "Arabic"]
];

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return "";
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 ** 2) return (bytes / 1024).toFixed(1) + " KB";
  if (bytes < 1024 ** 3) return (bytes / 1024 ** 2).toFixed(1) + " MB";
  return (bytes / 1024 ** 3).toFixed(2) + " GB";
}

function formatTime(seconds) {
  const value = Math.max(0, Number(seconds) || 0);
  const minutes = Math.floor(value / 60);
  return String(minutes).padStart(2, "0") + ":" + String(Math.floor(value % 60)).padStart(2, "0");
}

function fileFormat(file) {
  const extension = file?.name?.split(".").pop()?.toLowerCase();
  if (["wav", "mp3", "opus"].includes(extension)) return extension;
  if (file?.type === "audio/mpeg") return "mp3";
  if (file?.type === "audio/opus") return "opus";
  return "wav";
}

function setError(message = "") {
  elements.errorMessage.textContent = message;
  elements.errorMessage.hidden = !message;
}

function selectedLanguages() {
  return [...state.languages].slice(0, 4);
}

function renderLanguages() {
  elements.languageMenu.innerHTML = LANGUAGES.map(([code, label]) => {
    const selected = state.languages.has(code);
    return '<button type="button" class="language-option' + (selected ? " selected" : "") + '" data-language="' + code + '" role="option" aria-selected="' + selected + '"><span>' + label + '</span><small>' + code + "</small></button>";
  }).join("");
  elements.languageChipsContainer.innerHTML = [...state.languages].map((code) => {
    const label = LANGUAGES.find((entry) => entry[0] === code)?.[1] || code;
    return '<button type="button" class="language-chip" data-remove-language="' + code + '">' + label + " <span>×</span></button>";
  }).join("");
  elements.languagePlaceholder.textContent = state.languages.size
    ? state.languages.size + " language" + (state.languages.size === 1 ? "" : "s") + " selected"
    : "Select up to 4 languages…";
}

function toggleLanguage(code) {
  if (state.languages.has(code)) state.languages.delete(code);
  else if (state.languages.size < 4) state.languages.add(code);
  renderLanguages();
}

function vocabulary() {
  return elements.hotwords.value
    .split(/[,\n]/)
    .map((word) => word.trim())
    .filter(Boolean)
    .slice(0, 100);
}

function setBusy(busy, label) {
  state.busy = busy;
  elements.actionSpinner.classList.toggle("active", busy);
  elements.primaryAction.classList.toggle("loading", busy);
  if (label) elements.actionLabel.textContent = label;
  updateAction();
}

function updateAction() {
  const isLive = state.mode === "live";
  const liveActive = Boolean(state.live);
  elements.primaryAction.classList.toggle("danger", isLive && liveActive);

  if (isLive) {
    elements.primaryAction.disabled = state.busy || !state.configured;
    elements.actionLabel.textContent = liveActive ? "Stop streaming" : "Start live transcription";
  } else if (state.mode === "short") {
    elements.primaryAction.disabled = state.busy || !state.configured || !state.shortFile;
    if (!state.busy) elements.actionLabel.textContent = "Transcribe audio";
  } else {
    const hasSource = Boolean(state.longFile || elements.longUrl.value.trim());
    elements.primaryAction.disabled = state.busy || !state.configured || !hasSource;
    if (!state.busy) elements.actionLabel.textContent = "Start long-file job";
  }
}

function setMode(mode) {
  if (!FALLBACK_MODELS[mode] || mode === state.mode) return;
  if (state.live) stopLive();
  state.mode = mode;
  setError();
  elements.modelName.textContent = state.models[mode] || FALLBACK_MODELS[mode];
  elements.sourcePanel.dataset.mode = mode;
  elements.modeButtons.forEach((button) => {
    const active = button.dataset.mode === mode;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
  });
  elements.modeSources.forEach((source) => source.classList.toggle("hidden", source.id !== mode + "-source"));
  elements.secondaryTab.textContent = mode === "long" ? "Speakers" : "Words";
  document.querySelector("#empty-copy").textContent =
    mode === "live"
      ? "Start the microphone to see interim and final sentences appear here."
      : mode === "long"
        ? "Upload a long recording or enter a public URL, then start the asynchronous job."
        : "Add a short audio file and start transcription to see incremental results.";
  elements.audioPlayer.hidden = mode === "live";
  elements.liveSessionStrip.classList.toggle("hidden", mode !== "live");
  elements.footerStatus.textContent = state.configured ? "Ready" : "API key not configured";
  const savedResult = state.results[mode];
  if (savedResult) renderResult(savedResult);
  else clearResult();
  updateAction();
}

function clearResult() {
  state.latestResult = null;
  elements.resultTitle.textContent = "Transcript";
  elements.resultEmpty.classList.remove("hidden");
  elements.resultContent.classList.add("hidden");
  elements.copyJson.disabled = true;
  elements.transcriptText.textContent = "";
  elements.transcript.innerHTML = "";
  elements.secondary.innerHTML = "";
  elements.rawJson.textContent = "";
}

function fileDuration(file, callback) {
  const url = URL.createObjectURL(file);
  const audio = new Audio();
  audio.preload = "metadata";
  audio.onloadedmetadata = () => {
    callback(Number.isFinite(audio.duration) ? audio.duration : null);
    URL.revokeObjectURL(url);
  };
  audio.onerror = () => {
    callback(null);
    URL.revokeObjectURL(url);
  };
  audio.src = url;
}

function selectShortFile(file) {
  if (!file) return;
  if (file.size > MAX_SHORT_BYTES) {
    setError("Short-file mode accepts files up to 10 MB.");
    return;
  }
  setError();
  if (state.shortUrl) URL.revokeObjectURL(state.shortUrl);
  state.shortFile = file;
  state.shortUrl = URL.createObjectURL(file);
  elements.selectedFile.classList.remove("hidden");
  elements.selectedFileName.textContent = file.name;
  elements.selectedFileMeta.textContent = formatBytes(file.size);
  elements.audioPlayer.src = state.shortUrl;
  fileDuration(file, (duration) => {
    elements.selectedFileMeta.textContent = formatBytes(file.size) + (duration ? " · " + formatTime(duration) : "");
  });
  updateAction();
}

function clearShortFile() {
  if (state.shortUrl) URL.revokeObjectURL(state.shortUrl);
  state.shortFile = null;
  state.shortUrl = "";
  elements.fileInput.value = "";
  elements.selectedFile.classList.add("hidden");
  elements.audioPlayer.removeAttribute("src");
  updateAction();
}

function selectLongFile(file) {
  if (!file) return;
  if (file.size > MAX_LONG_LOCAL_BYTES) {
    setError("The temporary upload API accepts local files up to 1 GB. Use a public or OSS URL for files up to 2 GB.");
    return;
  }
  setError();
  state.longFile = file;
  elements.longSelectedFile.classList.remove("hidden");
  elements.longSelectedFileName.textContent = file.name;
  elements.longSelectedFileMeta.textContent = formatBytes(file.size);
  fileDuration(file, (duration) => {
    elements.longSelectedFileMeta.textContent = formatBytes(file.size) + (duration ? " · " + formatTime(duration) : "");
  });
  updateAction();
}

function clearLongFile() {
  state.longFile = null;
  elements.longFileInput.value = "";
  elements.longSelectedFile.classList.add("hidden");
  updateAction();
}

function bindDropZone(zone, input, onFile) {
  zone.addEventListener("click", () => input.click());
  zone.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") input.click();
  });
  input.addEventListener("change", () => onFile(input.files[0]));
  ["dragenter", "dragover"].forEach((name) => zone.addEventListener(name, (event) => {
    event.preventDefault();
    zone.classList.add("dragging");
  }));
  ["dragleave", "drop"].forEach((name) => zone.addEventListener(name, (event) => {
    event.preventDefault();
    zone.classList.remove("dragging");
  }));
  zone.addEventListener("drop", (event) => onFile(event.dataTransfer.files[0]));
}

function getSentences(result) {
  if (Array.isArray(result?.sentences)) return result.sentences;
  if (Array.isArray(result?.transcripts)) {
    return result.transcripts.flatMap((transcript) => transcript.sentences?.length ? transcript.sentences : [transcript]);
  }
  if (result?.sentence) return [result];
  if (typeof result?.text === "string") return [{ text: result.text }];
  return [];
}

function sentenceText(sentence) {
  return sentence.text || sentence.sentence || sentence.transcript || "";
}

function sentenceWords(sentence) {
  return sentence.words || sentence.word_timestamps || [];
}

function renderTranscript(sentences, interim = "") {
  if (!sentences.length && !interim) {
    elements.transcript.innerHTML = '<div class="empty-panel">No transcript text yet.</div>';
    return;
  }
  const rows = sentences.map((sentence, index) => {
    const start = sentence.start_time ?? sentence.begin_time ?? sentence.start;
    const end = sentence.end_time ?? sentence.end;
    const speaker = sentence.speaker_id ?? sentence.speaker;
    return "<tr>" +
      "<td>" + (start != null ? formatTime(Number(start) / 1000) : "—") + "</td>" +
      (state.mode === "long" ? "<td>" + escapeHtml(speaker ?? "—") + "</td>" : "") +
      "<td>" + escapeHtml(sentenceText(sentence)) + (index === sentences.length - 1 && interim ? " " : "") + "</td>" +
      "<td>" + (end != null ? formatTime(Number(end) / 1000) : "—") + "</td>" +
      "</tr>";
  }).join("");
  const finalText = sentences.map(sentenceText).filter(Boolean).join(" ");
  elements.transcriptText.innerHTML = escapeHtml(finalText) + (interim
    ? ' <span class="interim">' + escapeHtml(interim) + '</span><span class="caret"></span>'
    : "");
  elements.transcript.innerHTML = '<div class="table-wrap"><table><thead><tr><th>Start</th>' +
    (state.mode === "long" ? "<th>Speaker</th>" : "") +
    "<th>Transcript</th><th>End</th></tr></thead><tbody>" + rows + "</tbody></table></div>";
}

function renderSecondary(sentences) {
  if (state.mode === "long") {
    const bySpeaker = new Map();
    sentences.forEach((sentence) => {
      const speaker = sentence.speaker_id ?? sentence.speaker ?? "Unknown";
      if (!bySpeaker.has(speaker)) bySpeaker.set(speaker, []);
      bySpeaker.get(speaker).push(sentenceText(sentence));
    });
    if (!bySpeaker.size) {
      elements.secondary.innerHTML = '<div class="empty-panel">Enable speaker diarization to identify speakers.</div>';
      return;
    }
    elements.secondary.innerHTML = [...bySpeaker.entries()].map(([speaker, lines]) =>
      '<article class="speaker-card"><strong>Speaker ' + escapeHtml(speaker) + '</strong><p>' + escapeHtml(lines.join(" ")) + "</p></article>"
    ).join("");
    return;
  }
  const words = sentences.flatMap(sentenceWords);
  if (!words.length) {
    elements.secondary.innerHTML = '<div class="empty-panel">Word timestamps will appear here when returned by the model.</div>';
    return;
  }
  elements.secondary.innerHTML = '<div class="word-grid">' + words.map((word) => {
    const text = word.text || word.word || "";
    const start = word.start_time ?? word.start;
    return '<span class="word-pill"><strong>' + escapeHtml(text) + "</strong><small>" + escapeHtml(start ?? "—") + " ms</small></span>";
  }).join("") + "</div>";
}

function renderResult(result, options = {}) {
  state.latestResult = result;
  state.results[state.mode] = result;
  const sentences = options.sentences || getSentences(result);
  const interim = options.interim || "";
  elements.resultEmpty.classList.add("hidden");
  elements.resultContent.classList.remove("hidden");
  elements.resultTitle.textContent = options.title || (state.mode === "live" ? "Live transcript" : state.mode === "long" ? "Long-file transcript" : "Transcript");
  renderTranscript(sentences, interim);
  renderSecondary(sentences);
  elements.rawJson.textContent = JSON.stringify(result, null, 2);
  elements.copyJson.disabled = false;
}

function activateTab(name) {
  elements.tabs.forEach((tab) => {
    const active = tab.dataset.tab === name;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-selected", String(active));
  });
  elements.panels.forEach((panel) => {
    const active = panel.id === name + "-view";
    panel.classList.toggle("active", active);
  });
}

async function fileToDataUri(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

async function transcribeShort() {
  if (!state.shortFile) return;
  setError();
  setBusy(true, "Uploading audio…");
  elements.footerStatus.textContent = "Streaming model output";
  try {
    const audio = await fileToDataUri(state.shortFile);
    const response = await fetch("/api/transcribe/stream", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dataUri: audio, format: fileFormat(state.shortFile), languageHints: selectedLanguages(), hotwords: elements.hotwords.value })
    });
    if (!response.ok || !response.body) throw new Error((await response.json().catch(() => ({}))).error || "Transcription failed.");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let finalResult = null;
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
      const blocks = buffer.split("\n\n");
      buffer = blocks.pop() || "";
      for (const block of blocks) {
        const event = block.match(/^event:\s*(.+)$/m)?.[1] || "message";
        const data = block.match(/^data:\s*(.*)$/m)?.[1];
        if (!data) continue;
        const payload = JSON.parse(data);
        if (event === "error") throw new Error(payload.error || "Transcription failed.");
        if (event === "message") {
          finalResult = payload;
          renderResult(payload, { title: "Streaming transcript" });
        }
      }
      if (done) break;
    }
    if (!finalResult) throw new Error("The model returned no transcript.");
    elements.footerStatus.textContent = "Complete";
  } catch (error) {
    setError(error.message);
    elements.footerStatus.textContent = "Failed";
  } finally {
    setBusy(false);
  }
}

function uploadToOss(policy, file) {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    form.append("OSSAccessKeyId", policy.oss_access_key_id);
    form.append("Signature", policy.signature);
    form.append("policy", policy.policy);
    form.append("x-oss-object-acl", policy.x_oss_object_acl || "private");
    form.append("x-oss-forbid-overwrite", policy.x_oss_forbid_overwrite || "true");
    form.append("key", policy.upload_dir + "/" + file.name);
    form.append("success_action_status", "200");
    form.append("file", file);

    const xhr = new XMLHttpRequest();
    xhr.open("POST", policy.upload_host);
    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable) return;
      const percent = Math.round(event.loaded / event.total * 100);
      elements.longProgressBar.style.width = percent + "%";
      elements.longProgressText.textContent = "Uploading · " + percent + "%";
    };
    xhr.onload = () => xhr.status >= 200 && xhr.status < 300
      ? resolve("oss://" + policy.upload_dir + "/" + file.name)
      : reject(new Error("Temporary upload failed (" + xhr.status + ")."));
    xhr.onerror = () => reject(new Error("Temporary upload failed."));
    xhr.send(form);
  });
}

async function pollLongTask(taskId) {
  while (true) {
    const response = await fetch("/api/filetrans/tasks/" + encodeURIComponent(taskId));
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || "Could not read job status.");
    const status = String(body.status || "").toUpperCase();
    elements.longProgressText.textContent = status === "RUNNING" ? "Transcribing…" : "Queued…";
    if (["SUCCEEDED", "SUCCESS"].includes(status)) return body.result;
    if (["FAILED", "CANCELED", "UNKNOWN"].includes(status)) throw new Error(body.error || "The long-file job failed.");
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
}

async function transcribeLong() {
  setError();
  setBusy(true, "Preparing job…");
  elements.longProgress.classList.toggle("hidden", !state.longFile);
  elements.longProgressBar.style.width = "0%";
  try {
    let fileUrl = elements.longUrl.value.trim();
    if (!fileUrl) {
      if (!state.longFile) throw new Error("Choose a local file or enter a public URL.");
      elements.longProgressText.textContent = "Requesting secure upload…";
      const policyResponse = await fetch("/api/filetrans/upload-policy");
      const policy = await policyResponse.json();
      if (!policyResponse.ok) throw new Error(policy.error || "Could not prepare upload.");
      fileUrl = await uploadToOss(policy, state.longFile);
    }
    elements.longProgressBar.style.width = "100%";
    elements.longProgressText.textContent = "Submitting transcription job…";
    const startResponse = await fetch("/api/filetrans/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fileUrl, languageHints: selectedLanguages(), hotwords: elements.hotwords.value, diarizationEnabled: elements.diarization.checked })
    });
    const startBody = await startResponse.json();
    if (!startResponse.ok) throw new Error(startBody.error || "Could not start transcription job.");
    const result = await pollLongTask(startBody.taskId);
    renderResult(result, { title: "Long-file transcript", meta: "Job " + startBody.taskId.slice(0, 8) + " · Complete" });
    elements.longProgressText.textContent = "Complete";
    elements.footerStatus.textContent = "Complete";
  } catch (error) {
    setError(error.message);
    elements.longProgressText.textContent = "Failed";
    elements.footerStatus.textContent = "Failed";
  } finally {
    setBusy(false);
  }
}

function resampleToPcm16(input, inputRate) {
  const ratio = inputRate / 16000;
  const length = Math.round(input.length / ratio);
  const output = new Int16Array(length);
  for (let index = 0; index < length; index += 1) {
    const sourceIndex = index * ratio;
    const left = Math.floor(sourceIndex);
    const right = Math.min(left + 1, input.length - 1);
    const mix = sourceIndex - left;
    const sample = input[left] * (1 - mix) + input[right] * mix;
    output[index] = Math.max(-1, Math.min(1, sample)) * (sample < 0 ? 32768 : 32767);
  }
  return output.buffer;
}

function updateLiveResult() {
  const entries = [...state.liveSentences.values()];
  const finalSentences = entries.filter((entry) => entry.sentence_end !== false);
  const interim = entries.filter((entry) => entry.sentence_end === false).map(sentenceText).join(" ");
  const result = { mode: "live", sentences: entries, events: state.liveMessages };
  renderResult(result, {
    title: "Live transcript",
    meta: finalSentences.length + " final · " + (interim ? "Listening" : "Waiting"),
    sentences: finalSentences,
    interim
  });
}

function finishLiveUi(status = "Stopped") {
  if (!state.live) return;
  clearInterval(state.live.timer);
  state.live.processor?.disconnect();
  state.live.source?.disconnect();
  state.live.silentGain?.disconnect();
  state.live.stream?.getTracks().forEach((track) => track.stop());
  state.live.context?.close().catch(() => {});
  state.live = null;
  elements.liveStatus.textContent = status;
  elements.liveDot.classList.remove("active");
  elements.liveMicIcon.classList.remove("active");
  elements.liveSourceCard.classList.remove("streaming");
  elements.liveSessionStrip.classList.remove("active");
  elements.footerStatus.textContent = status;
  updateAction();
}

function stopLive() {
  if (!state.live) return;
  elements.liveStatus.textContent = "Finishing…";
  state.live.processor?.disconnect();
  state.live.stream?.getTracks().forEach((track) => track.stop());
  if (state.live.socket.readyState === WebSocket.OPEN) {
    state.live.socket.send(JSON.stringify({ type: "finish" }));
    state.live.finishTimeout = setTimeout(() => {
      state.live?.socket.close();
      finishLiveUi();
    }, 5000);
  } else {
    state.live.socket.close();
    finishLiveUi();
  }
}

async function startLive() {
  setError();
  setBusy(true, "Opening microphone…");
  try {
    const deviceId = elements.liveDevice.value;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: deviceId ? { deviceId: { exact: deviceId }, channelCount: 1, echoCancellation: true } : { channelCount: 1, echoCancellation: true }
    });
    await refreshAudioDevices();
    const protocol = location.protocol === "https:" ? "wss:" : "ws:";
    const socket = new WebSocket(protocol + "//" + location.host + "/api/live");
    const context = new AudioContext();
    const source = context.createMediaStreamSource(stream);
    const processor = context.createScriptProcessor(4096, 1, 1);
    const silentGain = context.createGain();
    silentGain.gain.value = 0;
    source.connect(processor);
    processor.connect(silentGain);
    silentGain.connect(context.destination);
    state.liveSentences.clear();
    state.liveMessages = [];
    state.live = { socket, stream, context, source, processor, silentGain, startedAt: Date.now(), ready: false, timer: null, finishTimeout: null };

    processor.onaudioprocess = (event) => {
      if (!state.live?.ready || socket.readyState !== WebSocket.OPEN) return;
      socket.send(resampleToPcm16(event.inputBuffer.getChannelData(0), context.sampleRate));
    };
    socket.onopen = () => socket.send(JSON.stringify({ type: "start", languageHints: selectedLanguages(), hotwords: elements.hotwords.value }));
    socket.onmessage = (event) => {
      const message = JSON.parse(event.data);
      state.liveMessages.push(message);
      if (message.type === "ready") {
        state.live.ready = true;
        elements.liveStatus.textContent = "Listening";
        elements.liveDot.classList.add("active");
        elements.liveMicIcon.classList.add("active");
        elements.liveSourceCard.classList.add("streaming");
        elements.liveSessionStrip.classList.add("active");
        state.live.timer = setInterval(() => {
          elements.liveClock.textContent = "Live · " + formatTime((Date.now() - state.live.startedAt) / 1000);
        }, 250);
        setBusy(false);
        updateAction();
      } else if (message.type === "result") {
        const sentence = message.result?.sentence;
        if (sentence && typeof sentence === "object") {
          const id = sentence.sentence_id ?? sentence.id ?? 0;
          state.liveSentences.set(id, sentence);
          updateLiveResult();
        }
      } else if (message.type === "error") {
        setError(message.error || "Live transcription failed.");
        finishLiveUi("Failed");
      } else if (message.type === "finished") {
        clearTimeout(state.live?.finishTimeout);
        finishLiveUi("Complete");
      }
    };
    socket.onerror = () => {
      setError("Could not connect to the live transcription service.");
      finishLiveUi("Failed");
    };
    socket.onclose = () => {
      if (state.live) finishLiveUi(state.liveSentences.size ? "Complete" : "Stopped");
    };
  } catch (error) {
    setError(error.message || "Microphone access failed.");
    finishLiveUi("Failed");
    setBusy(false);
  }
}

async function refreshAudioDevices() {
  if (!navigator.mediaDevices?.enumerateDevices) return;
  const devices = (await navigator.mediaDevices.enumerateDevices()).filter((device) => device.kind === "audioinput");
  const current = elements.liveDevice.value;
  elements.liveDevice.innerHTML = devices.length
    ? devices.map((device, index) => '<option value="' + escapeHtml(device.deviceId) + '">' + escapeHtml(device.label || "Microphone " + (index + 1)) + "</option>").join("")
    : '<option value="">Default microphone</option>';
  if (devices.some((device) => device.deviceId === current)) elements.liveDevice.value = current;
}

function writeAscii(view, offset, text) {
  for (let index = 0; index < text.length; index += 1) view.setUint8(offset + index, text.charCodeAt(index));
}

function encodeWav(chunks, sampleRate) {
  const inputLength = chunks.reduce((total, chunk) => total + chunk.length, 0);
  const input = new Float32Array(inputLength);
  let inputOffset = 0;
  chunks.forEach((chunk) => {
    input.set(chunk, inputOffset);
    inputOffset += chunk.length;
  });
  const outputRate = 16000;
  const ratio = sampleRate / outputRate;
  const sampleCount = Math.round(input.length / ratio);
  const samples = new Float32Array(sampleCount);
  for (let index = 0; index < sampleCount; index += 1) {
    const sourceIndex = index * ratio;
    const left = Math.floor(sourceIndex);
    const right = Math.min(left + 1, input.length - 1);
    const mix = sourceIndex - left;
    samples[index] = input[left] * (1 - mix) + input[right] * mix;
  }
  const buffer = new ArrayBuffer(44 + sampleCount * 2);
  const view = new DataView(buffer);
  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + sampleCount * 2, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, outputRate, true);
  view.setUint32(28, outputRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(view, 36, "data");
  view.setUint32(40, sampleCount * 2, true);
  let offset = 44;
  for (const value of samples) {
    const sample = Math.max(-1, Math.min(1, value));
    view.setInt16(offset, sample * (sample < 0 ? 32768 : 32767), true);
    offset += 2;
  }
  return new Blob([buffer], { type: "audio/wav" });
}

function stopRecording() {
  if (!state.recording) return;
  const recording = state.recording;
  clearInterval(recording.timer);
  clearTimeout(recording.limitTimer);
  recording.processor.disconnect();
  recording.source.disconnect();
  recording.silentGain.disconnect();
  recording.stream.getTracks().forEach((track) => track.stop());
  recording.context.close().catch(() => {});
  state.recording = null;
  const blob = encodeWav(recording.chunks, recording.sampleRate);
  selectShortFile(new File([blob], "recording.wav", { type: "audio/wav" }));
  elements.recordRow.classList.remove("recording");
  elements.recordIcon.classList.remove("active");
  elements.recordButton.textContent = "Start recording";
  elements.recordTimer.textContent = "00:00 / 05:00";
}

async function startRecording() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const context = new AudioContext();
    const source = context.createMediaStreamSource(stream);
    const processor = context.createScriptProcessor(4096, 1, 1);
    const silentGain = context.createGain();
    const chunks = [];
    const startedAt = Date.now();
    silentGain.gain.value = 0;
    source.connect(processor);
    processor.connect(silentGain);
    silentGain.connect(context.destination);
    processor.onaudioprocess = (event) => chunks.push(new Float32Array(event.inputBuffer.getChannelData(0)));
    state.recording = {
      stream,
      context,
      source,
      processor,
      silentGain,
      chunks,
      sampleRate: context.sampleRate,
      timer: setInterval(() => elements.recordTimer.textContent = formatTime((Date.now() - startedAt) / 1000) + " / 05:00", 250),
      limitTimer: setTimeout(stopRecording, 5 * 60 * 1000)
    };
    elements.recordRow.classList.add("recording");
    elements.recordIcon.classList.add("active");
    elements.recordButton.textContent = "Stop recording";
  } catch (error) {
    setError(error.message || "Microphone access failed.");
  }
}

async function loadConfig() {
  try {
    const response = await fetch("/api/config");
    const config = await response.json();
    state.configured = Boolean(config.configured);
    state.models = { ...FALLBACK_MODELS, ...(config.models || {}) };
    elements.modelName.textContent = state.models[state.mode];
    elements.keyStatus.className = "key-status " + (state.configured ? "" : "missing");
    elements.keyStatus.innerHTML = '<span class="status-dot" aria-hidden="true"></span>' + (state.configured ? "API key configured" : "API key missing");
    elements.footerStatus.textContent = state.configured ? "Ready" : "Add DASHSCOPE_API_KEY to .env";
  } catch {
    elements.footerStatus.textContent = "Could not load configuration";
  }
  updateAction();
}

elements.modeButtons.forEach((button) => button.addEventListener("click", () => setMode(button.dataset.mode)));
elements.languageTrigger.addEventListener("click", () => {
  const open = elements.languageMenu.classList.toggle("hidden");
  elements.languageTrigger.setAttribute("aria-expanded", String(!open));
});
elements.languageMenu.addEventListener("click", (event) => {
  const option = event.target.closest("[data-language]");
  if (option) toggleLanguage(option.dataset.language);
});
elements.languageChipsContainer.addEventListener("click", (event) => {
  const chip = event.target.closest("[data-remove-language]");
  if (chip) toggleLanguage(chip.dataset.removeLanguage);
});
document.addEventListener("click", (event) => {
  if (!event.target.closest(".language-field")) {
    elements.languageMenu.classList.add("hidden");
    elements.languageTrigger.setAttribute("aria-expanded", "false");
  }
});
elements.tabs.forEach((tab) => tab.addEventListener("click", () => activateTab(tab.dataset.tab)));
elements.clearFile.addEventListener("click", clearShortFile);
elements.clearLongFile.addEventListener("click", clearLongFile);
elements.longUrl.addEventListener("input", updateAction);
elements.hotwords.addEventListener("input", () => {
  document.querySelector("#hotword-count").textContent = elements.hotwords.value.length + " / 500";
});
elements.recordButton.addEventListener("click", () => state.recording ? stopRecording() : startRecording());
elements.primaryAction.addEventListener("click", () => {
  if (state.mode === "live") state.live ? stopLive() : startLive();
  else if (state.mode === "short") transcribeShort();
  else transcribeLong();
});
elements.copyJson.addEventListener("click", async () => {
  await navigator.clipboard.writeText(JSON.stringify(state.latestResult || {}, null, 2));
  const original = elements.copyJson.textContent;
  elements.copyJson.textContent = "Copied";
  setTimeout(() => elements.copyJson.textContent = original, 1200);
});
document.querySelector("#expand-result").addEventListener("click", () => document.querySelector("#result-panel").classList.toggle("expanded"));

bindDropZone(elements.dropZone, elements.fileInput, selectShortFile);
bindDropZone(elements.longDropZone, elements.longFileInput, selectLongFile);
refreshAudioDevices().catch(() => {});
renderLanguages();
loadConfig();
updateAction();
