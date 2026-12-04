# J.A.R.V.I.S.

Assistente pessoal de voz em tempo real rodando localmente com **Next.js (App Router)**, **TypeScript**, **Tailwind CSS** e **Gemini Live API** (`@google/genai`).

## Funcionalidades (v1)
- Conversa por voz bidirecional de baixa latência via WebSocket (`16kHz` PCM captura via `AudioWorklet` -> `24kHz` PCM playback).
- Interrupção natural enquanto o assistente fala (**barge-in**).
- Interface HUD dark mode com orbe e visualizador de áudio reativo em Canvas 60fps.
- Painel lateral de telemetria com transcrição de voz e registro de ferramentas executadas.
- Autenticação segura com **tokens efêmeros** (`/api/session`), sem expor a `GEMINI_API_KEY` no frontend.
- Function Calling inicial:
  - `get_current_time`: data, hora e fuso horário locais.
  - `manage_notes`: memória persistente em `data/memory.json` via `/api/notes`.
  - `open_url`: abre URLs ou buscas em uma nova aba.

## Como rodar localmente

1. Instale as dependências:
   ```bash
   npm install
   ```

2. Crie `.env.local` a partir de `.env.example`:
   ```env
   GEMINI_API_KEY=sua_chave_aqui
   GEMINI_LIVE_MODEL=gemini-2.5-flash-native-audio-preview-12-2025
   ```

3. Inicie o servidor:
   ```bash
   npm run dev
   ```

4. Abra `http://localhost:3000` no Chrome ou Edge e clique em **Iniciar J.A.R.V.I.S.**
