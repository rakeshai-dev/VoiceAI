# VoiceAI Studio

[![CI Pipeline](https://github.com/rakeshai-dev/VoiceAI/actions/workflows/ci.yml/badge.svg)](https://github.com/rakeshai-dev/VoiceAI/actions/workflows/ci.yml)

A full-stack, multi-tenant **Real-Time Voice AI Platform** built from scratch in TypeScript, Node.js, and React. Create custom voice agents, ground them on private PDF/text knowledge bases (RAG), stream live responses across OpenRouter / Gemini / Groq / OpenAI with Deepgram Nova-3 STT and Cartesia Sonic TTS, inspect persisted conversation transcripts & recordings, and embed scoped website voice widgets.

---

## Architecture

```mermaid
flowchart LR
  Browser["React Studio / Embedded Widget"]
  subgraph Server["Node.js + Express + WebSocket Server"]
    Auth["Workspace Auth (scrypt + HttpOnly Cookies)"]
    Speech["One-Time Ticket WS Proxy (/speech)"]
    Conv["Streaming Turn Engine (SSE + SentenceBuffer)"]
    RAG["Agent Knowledge Base (PDF/Text RAG)"]
    Tools["Bounded Tool Runner & end_call Gate"]
    Store["MongoDB Atlas / Local Storage + Cloudinary"]
  end
  Deepgram["Deepgram Nova-3 STT"]
  LLM["OpenRouter / Groq / Gemini / OpenAI"]
  Cartesia["Cartesia Sonic TTS"]

  Browser -- "Audio Packets (WS)" --> Speech
  Speech -- "Streaming PCM" --> Deepgram
  Browser -- "User Turn (HTTPS/SSE)" --> Auth --> Conv
  Conv --> RAG
  Conv --> Tools
  Conv -- "Streamed Tokens" --> LLM
  Conv -- "Sentence Segments" --> Cartesia
  Conv --> Store
```

---

## Core Capabilities

- **Multi-Tenant Workspace Auth & Security**: `scrypt` password hashing with per-user salts, hashed opaque session tokens in `HttpOnly` + `SameSite=Lax` cookies, `sameOrigin` CSRF checks, scoped CSP/CORS headers, `trust proxy`, and strict workspace isolation.
- **Multi-Provider Streaming LLM Engine**: Streams tokens and tool calls via Server-Sent Events (SSE) with `AbortController` cancellation across **OpenRouter** (`openrouter/free` & custom slugs), **Google Gemini**, **Groq**, and **OpenAI**.
- **Cloud & Browser Voice Pipeline**:
  - Authenticated one-use-ticket WebSocket proxy to **Deepgram Nova-3** for live speech-to-text with interim results and endpointing.
  - Sentence-level streaming synthesis via **Cartesia Sonic** (`audio/pcm` & `audio/wav`) with per-workspace character/credit guards.
  - Zero-cost browser Web Speech API fallback for local demos.
- **Knowledge Base (RAG)**: Upload PDFs (`pdf-parse`) or paste text per agent, chunked and indexed with source citations surfaced inline in Playground and Conversation History.
- **Embeddable Website Widget**: Snapshot-versioned agent publishing with strict allowed-origin checks, short-lived guest tokens, per-deployment quotas, and instant revocation.
- **Call Recordings & Paginated History**: Two-sided mixed audio capture uploaded to private **Cloudinary** storage (proxied server-side, never exposing raw delivery URLs), plus searchable, paginated conversation transcripts.
- **Automated Verification**: 21 Jest suites (207 unit & integration tests) covering auth isolation, SSE/UTF-8 framing, tool safety, RAG extraction, recording cleanup recovery, and voice turn lifecycle.

---

## Quick Start (Local Development)

### Prerequisites
- **Node.js 20+**
- Optional free-tier API keys for live cloud voice: **OpenRouter** (free tier), **Deepgram** (starter credit), **Cartesia** (free tier), **MongoDB Atlas M0**, **Cloudinary**.

### 1. Install Dependencies
```bash
npm ci
npm --prefix client ci
```

### 2. Configure Environment
Copy `.env.example` to `.env`:

- **Zero-cost local demo mode** (no API keys required):
  ```env
  VOICEAI_RUNTIME_MODE=demo
  VOICEAI_SPEECH_MODE=browser
  VOICEAI_LEGACY_DEMO=false
  MONGODB_URI=
  REDIS_ENABLED=false
  ```
- **Live cloud voice mode**:
  Set `VOICEAI_RUNTIME_MODE=live`, `VOICEAI_SPEECH_MODE=cloud`, and add `OPENROUTER_API_KEY` (or `GROQ_API_KEY` / `GEMINI_API_KEY` / `OPENAI_API_KEY`), `DEEPGRAM_API_KEY`, and `CARTESIA_API_KEY`.

### 3. Run Backend & Frontend
```bash
# Terminal 1 — Backend API & WebSockets (http://localhost:8000)
npm run dev

# Terminal 2 — React Studio UI (http://localhost:5173)
npm run client:dev
```

Open **`http://localhost:5173`**, create an account, customize a starter agent, upload a knowledge document, and test live voice or text conversations.

### 4. Run with Docker
```bash
docker compose -f docker-compose.demo.yml up --build
```

---

## Validation Commands

```bash
npm run typecheck                                        # Backend TypeScript check
npm run client:build                                     # Frontend TypeScript + Vite build
npm test -- --runInBand --cacheDirectory .jest-cache     # 21 suites / 207 tests
```

---

## Project Documentation & Roadmap

- **[Production Readiness Roadmap](PRODUCTION_ROADMAP.md)** — Active engineering milestones (sub-1s server-side WebRTC/WebSocket streaming, Silero VAD barge-in, Hybrid Vector RAG with MongoDB Atlas Vector Search, Redis distributed budgets, and LLM-as-a-Judge evals).
- **[Implementation Status](docs/IMPLEMENTATION_STATUS.md)** — Detailed engineering checkpoints and honest validation boundaries.
- **[Free Start & Service Costs](docs/FREE_START_AND_SERVICE_COSTS.md)** — Zero-cost and low-budget provider setup guide.
- **[Deploy on Render](docs/DEPLOY_RENDER.md)** — Docker Blueprint hosting instructions.
