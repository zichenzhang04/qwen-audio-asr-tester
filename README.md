# Qwen Audio ASR Tester

A local web UI for testing all three Alibaba Cloud Qwen Audio 3.0 ASR Flash variants in China (Beijing).

## Features

- **Live streaming:** `qwen-audio-3.0-asr-flash-streaming` sends 16 kHz PCM microphone audio over WebSocket and displays interim and final sentences.
- **Short file:** `qwen-audio-3.0-asr-flash` uploads WAV, MP3, or OPUS files up to 10 MB and reads the provider's SSE response as it arrives.
- **Long file:** `qwen-audio-3.0-asr-flash-filetrans` submits asynchronous transcription jobs, polls their status, and optionally identifies speakers.
- Local long-file uploads can be up to 1 GB due to the temporary-upload API; HTTP/HTTPS/OSS URLs can use the model's 2 GB and 12-hour limits.
- Set up to four language hints and optional inline hotwords, then inspect sentence/word timing and raw JSON.
- Keeps `DASHSCOPE_API_KEY` on the local Node server; it is never sent to browser code.

## Run

1. Copy `.env.example` to `.env`.
2. Put a China (Beijing) Model Studio API key in `DASHSCOPE_API_KEY`.
3. Install the WebSocket dependency and start the app:

   ```bash
   npm install
   npm start
   ```

4. Open <http://127.0.0.1:4173>.

Node.js 20 or newer is required.

## Test

```bash
npm test
```

The default Beijing endpoint is `https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation`. To use a workspace-specific Beijing endpoint, set `DASHSCOPE_BASE_URL` in `.env`; the server derives the matching WebSocket, file-transcription, and task URLs from that origin.

## Security

`.env` is ignored by Git. Do not paste the key into `public/` or commit it.
