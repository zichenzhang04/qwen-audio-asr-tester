# Qwen Audio ASR Tester

A dependency-free local web UI for testing Alibaba Cloud's exact `qwen-audio-3.0-asr-flash` model in China (Beijing).

## Features

- Upload or drag in WAV, MP3, and OPUS files up to 10 MB.
- Record up to five minutes from the browser microphone; recordings are encoded locally as WAV.
- Set up to four language hints and optional inline hotwords.
- Inspect transcript text, sentence and word timestamps, and the raw JSON response.
- Keeps `DASHSCOPE_API_KEY` on the local Node server; it is never sent to browser code.

## Run

1. Copy `.env.example` to `.env`.
2. Put a China (Beijing) Model Studio API key in `DASHSCOPE_API_KEY`.
3. Start the app:

   ```bash
   npm start
   ```

4. Open <http://127.0.0.1:4173>.

Node.js 20 or newer is required. There are no npm dependencies to install.

## Test

```bash
npm test
```

The default Beijing endpoint is `https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation`. To use a workspace-specific Beijing endpoint, set `DASHSCOPE_BASE_URL` in `.env`.

## Security

`.env` is ignored by Git. Do not paste the key into `public/` or commit it.
