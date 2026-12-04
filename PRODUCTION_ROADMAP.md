# VoiceAI — Production Readiness & Job-Offer Roadmap

This document is the master engineering plan to take **VoiceAI** from a strong local MVP to a **production-grade, sub-second Voice AI platform** that you can deploy, test end-to-end, and use to stand out for AI / Voice AI / Full-Stack Engineering roles.

---

## 1. Immediate Cleanup & Credibility Fixes (Week 1)

Fix these before sharing the repository with any recruiter or hiring manager:

- [ ] **Rotate API credentials** (if any keys were present on the machine during the earlier PolinRider incident): `GEMINI_API_KEY`, `DEEPGRAM_API_KEY`, `CARTESIA_API_KEY`, `OPENAI_API_KEY`, `GROQ_API_KEY`, `MONGODB_URI`, `CLOUDINARY_*`, `JWT_SECRET`.
- [ ] **Clean public Git history**: Ensure the public branch has clean engineering commits rather than malware-removal commits at the top of `git log`.
- [ ] **Fix `.github/workflows/ci.yml`**:
  - Remove broken `server/benchmark/locustfile.py` step, placeholder `yourusername/voiceai` Docker Hub push, and dummy `echo "Deploy..."` jobs.
  - Keep real, passing checks: `npm run typecheck`, `npm run lint`, `npm test`, `npm run client:build`, and `docker build`.
  - Add a green CI badge to `README.md`.
- [ ] **Fix broken links & clutter**:
  - Fix broken doc links in `README.md` (`FEATURE_PRESERVATION.md`, `VOICEAI_PLATFORM_REVIEW_AND_BUILD_PLAN.md`, `SHOWCASE_RELEASE.md`).
  - Remove local/test artifacts from Git: `.mcp.json`, `server/data/recordings/*.webm`, and sample `server/data/*.json` files.
  - Prune unused dependencies in `package.json` (e.g., `pg`, `socket.io`, `socket.io-client` if unused).
- [ ] **Trim simulated UI tabs**: Hide or remove in-memory simulated tabs (Campaigns, HITL, simulated Telephony) from the primary navigation so every visible feature in the studio is 100% real and backed by persistent storage.

---

## 2. Core Architecture Improvements (Week 2–3)

### A. Sub-1s Full-Duplex Voice Pipeline (Biggest Impact)
**Current bottleneck**: Browser mic → WebSocket → Deepgram → Browser receives transcript → Browser opens HTTP SSE (`POST /api/conversations/:id/turns`) → LLM streams text → Browser makes a separate HTTP `POST /api/conversations/:id/speak` per sentence to Cartesia `/tts/bytes`. This extra round-trip causes 4.6s–9.7s first-audio latency.

- [ ] **Move STT → LLM → TTS completely server-side** over a single real-time media channel:
  - **Option 1 (Industry Standard)**: Integrate **LiveKit Agents (WebRTC)** for sub-second audio transport, built-in echo cancellation (AEC), and SIP telephony readiness.
  - **Option 2 (Custom Node/TS)**: Unify over a single bidirectional WebSocket where Deepgram final/interim transcripts feed directly into the LLM stream, and LLM tokens stream directly into **Cartesia's WebSocket TTS API** (`wss://api.cartesia.ai/tts/websocket`) with context continuations, piping PCM audio chunks straight back to the client.
- [ ] **Real Acoustic Barge-In (Silero VAD)**:
  - Replace text-matching echo heuristics in `shared/continuousVoice.ts` with real **Silero VAD** (`@ricky0123/vad-web` on client or `onnxruntime-node` on server) + WebRTC AEC.
  - On user speech detection during agent playback: immediately abort the LLM `AbortController`, cancel Cartesia TTS generation, and flush the client audio playback queue.
- [ ] **Target SLA**: Measure and verify **< 1,000 ms P50** end-to-end (end-of-user-speech → first audible agent byte).

### B. Hybrid Semantic RAG (`server/src/services/rag.ts`)
**Current limitation**: `computeVector()` uses exact-word term-frequency (TF) cosine similarity over an in-memory array, missing synonyms and paraphrased questions.

- [ ] Generate vector embeddings on document ingestion (`text-embedding-004` via Gemini or `text-embedding-3-small` via OpenAI).
- [ ] Store embeddings in **MongoDB Atlas Vector Search** (free M0 tier supports vector indexes).
- [ ] Implement **Hybrid Search** (Vector similarity + keyword/BM25 score fusion) with a relevance threshold and inline chunk citations in the transcript viewer.

### C. Production Database & Distributed State (`server/src/services/database.ts`, `speech.ts`, `conversations.ts`)
**Current limitation**: `PersistentStore` loads full MongoDB collections into RAM and diffs on `save()`; active sessions, one-time speech tickets, rate limits, and workspace credit budgets live in in-memory `Map`s (single-instance only, lost on restart).

- [ ] Replace `PersistentStore` full-collection caching with direct MongoDB CRUD queries and compound indexes (`{ workspace_id: 1, updated_at: -1 }`).
- [ ] Move rate limiting, one-time speech tickets, and durable per-workspace usage/credit budgets to **Redis** (`ioredis` is already installed).
- [ ] Add atomic write/error handling and structured JSON logging with request/session correlation IDs.

---

## 3. Production Features to Add (Week 3–4)

These features directly mirror what Voice AI companies build in production:

1. **Per-Turn Latency Waterfall Telemetry**
   - Instrument every turn with precise timestamps (`server/src/telemetry/latency_spans.ts`):
     `VAD Endpointing → STT Final → RAG Retrieval → LLM TTFT → TTS TTFB → First Audio Byte`
   - Render a clean horizontal waterfall bar per turn in **Conversation History** + aggregate P50/P95 metrics in Analytics.
2. **One Real Inbound/Outbound Phone Call (Telephony)**
   - Retire the legacy `pipeline.ts` mock path and wire `server/src/transport/twilio_stream.ts` (G.711 μ-law ↔ PCM16 transcoding + Twilio `clear` barge-in) directly into your unified real-time runtime.
   - Enforce Twilio webhook signature verification (`server/src/middleware/twilio_auth.ts`).
   - Connect one live Twilio phone number (or LiveKit SIP trunk) so anyone can dial your agent from a real phone.
3. **Real Automated Voice Evals (LLM-as-a-Judge)**
   - Replace the simulated `EvalsTab` with a real evaluation runner that executes saved test scenarios against an agent version and scores:
     - **Grounding / Hallucination** (did it stick to retrieved RAG docs?)
     - **Tool-Call Accuracy** (did it call the right tool with valid arguments?)
     - **Spoken Conciseness** (short, natural voice-friendly replies)
     - **Latency SLA Pass/Fail**
   - Persist eval runs in MongoDB so you can compare Agent v1 vs v2.
4. **Real External Tool Execution**
   - Add at least **one real, non-mocked tool** with timeout, retry, and schema validation:
     - **Signed Outbound Webhooks** (HMAC-SHA256 signed POST to any user-configured URL, e.g., Slack/Zapier/n8n/custom API), and/or
     - **Real Calendar Booking** (Cal.com API or Google Calendar API).
5. **Portfolio Showcase Presentation**
   - Rewrite `README.md` with: Live Demo URL, 60–90s video walkthrough, Mermaid architecture diagram, real measured P50/P95 latency table, and one-command Docker setup.

---

## 4. End-to-End Deployment & Testing Checklist

Before calling the project "Production-Ready", verify every single item on a live HTTPS deployment:

### Pre-Deploy
- [ ] `npm run typecheck` passes with 0 errors.
- [ ] `npm run lint` passes with 0 errors.
- [ ] `npm test` passes all unit & integration suites.
- [ ] `npm run client:build` succeeds cleanly.
- [ ] `docker build -t voiceai .` builds and boots locally with `.env`.

### Live HTTPS Deployment Verification
- [ ] **Auth & Multi-Tenancy**: Sign up as User A and User B; confirm User B cannot access User A's agents, knowledge docs, transcripts, or recordings (403/404).
- [ ] **Knowledge & Hybrid RAG**: Upload a real PDF, ask a paraphrased question (different wording from the PDF), and verify the correct chunk is retrieved and cited.
- [ ] **Real Microphone Voice Call (Chrome & Edge)**:
  - Complete 5 continuous turns hands-free without clicking between turns.
  - **Barge-In Test**: Interrupt the agent mid-sentence; verify agent audio stops within < 300 ms and responds to the new utterance.
  - **End-Call Test**: Say goodbye; verify goodbye plays cleanly, recording uploads to Cloudinary, and microphone indicator turns off.
- [ ] **Latency Check**: Inspect the Latency Waterfall in History; verify real end-to-end P50 is < 1.2s (target < 850 ms).
- [ ] **Real Tool Call**: Trigger your live webhook or calendar booking tool during a voice call and confirm the external action succeeded.
- [ ] **Embeddable Widget**: Embed `widget.js` on a separate test domain; verify allowed origin works, disallowed origin is blocked, and revoking the deployment immediately invalidates guest sessions.
- [ ] **Live Phone Call**: Dial the Twilio/SIP number from a real mobile phone, ask a RAG question, interrupt the agent, and verify the call transcript + latency appear in History.
- [ ] **Budget & Abuse Guards**: Confirm Redis rate limits and daily workspace/guest caps return `429` cleanly when exceeded.

---

## 5. Free Credits, Starter Tiers & Low-Cost Top-Up Guide

You do **not** need a big budget to build, deploy, and demo a production Voice AI platform. You can start with **\$0** for almost everything, and spend **~\$15–\$25 total in one-time pay-as-you-go top-ups** (with strict spending caps) to keep a live demo + real phone number running for months.

### Free Tiers & Introductory Credits

| Service | Role | Free Tier / Credits | How to Get Started |
| --- | --- | --- | --- |
| **Deepgram** | Streaming STT (`nova-3`) | **\$200 free introductory credit** (no credit card usually needed to start; lasts hundreds of hours of audio) | Sign up at `console.deepgram.com` |
| **Google AI Studio (Gemini)** | LLM (`gemini-2.5-flash`) + Embeddings | **Free tier** with generous daily RPM/RPD limits for dev & demos | Get API key at `aistudio.google.com` |
| **Groq** | Ultra-fast LLM (`llama-3.3-70b` / `llama-3.1-8b`) | **Free developer tier** (great for ultra-low TTFT < 150 ms) | Sign up at `console.groq.com` |
| **Cartesia** | Ultra-low-latency TTS (`sonic`) | **Free tier** (~20,000 credits/month) | Sign up at `play.cartesia.ai` |
| **LiveKit Cloud** | WebRTC Media Transport + Agents | **Free Build tier** (1,000 agent session minutes/month + starter inference credits) | Sign up at `cloud.livekit.io` |
| **MongoDB Atlas** | Database + Vector Search | **Free M0 Sandbox** (512 MB storage, supports Atlas Vector Search) | Sign up at `cloud.mongodb.com` |
| **Upstash Redis** | Distributed Rate Limits, Tickets & Budgets | **Free tier** (500K commands/month, serverless TLS Redis) | Sign up at `console.upstash.com` |
| **Cloudinary** | Call Recording Storage | **Free tier** (25 credits/month) | Sign up at `cloudinary.com` |
| **Render / Fly.io** | Docker Hosting (HTTPS) | **Free tier** on Render (spins down on idle) or pay-as-you-go small VM on Fly.io (~\$3–\$5/mo for always-on) | `render.com` / `fly.io` |

### When & How to Top Up (Recommended Minimal Budget: ~\$15–\$25 Total)

If you want **zero rate-limit hiccups during recruiter demos** and a **real phone number**, use small pay-as-you-go top-ups with **hard monthly spend limits**:

1. **Twilio (Real Phone Number — ~\$15–\$20 top-up)**
   - Twilio's free trial plays a trial message before every call and only calls verified numbers.
   - Upgrading with a **\$20 one-time prepaid top-up** removes the trial banner, lets you rent 1 US number (~\$1.15/month), and covers hundreds of inbound/outbound test minutes.
   - *Tip*: Disable "Auto-Recharge" in Twilio Billing so your card is never charged automatically.
2. **Cartesia (\$5/month Pro or pay-as-you-go)**
   - If you exceed the 20K free monthly characters during heavy testing, the **\$5/month Pro plan** gives plenty of headroom and commercial usage rights.
3. **OpenAI / Gemini Pay-as-You-Go (\$5 one-time top-up — Optional)**
   - A **\$5 prepaid credit** on OpenAI (for `gpt-4o-mini` + `text-embedding-3-small`) or billing-enabled Gemini API removes free-tier rate limits and lasts for thousands of voice turns.
   - Always set a **Hard Usage Limit of \$5–\$10/month** in the provider billing dashboard.
4. **Always-On Hosting (~\$5–\$7/month — Optional for Job Hunt)**
   - Render's free tier sleeps after 15 minutes of inactivity (causing a 30–50s cold start when a recruiter clicks your link).
   - During your active job-hunting months, upgrading to Render Starter (\$7/mo) or a small Fly.io machine (~\$3–\$5/mo) keeps your live demo instant.

### Bonus Free Credits (If Eligible)
- **GitHub Student Developer Pack** (`education.github.com/pack`): If you have a student email/ID, you get free cloud credits (DigitalOcean \$200, Azure \$100, MongoDB Atlas credits, free `.me`/`.tech` domain).
- **Cloud Startup / Developer Programs**: Google Cloud (\$300 90-day trial for new accounts—usable for Gemini Vertex AI, Cloud Run, and Compute) and AWS Free Tier.

### Cost-Safety Rules (Never Get a Surprise Bill)
1. **Keep `VOICEAI_PUBLIC_LIVE=false`** until Redis per-IP and per-deployment daily turn caps are active.
2. **Enforce hard caps in code**: max 5 minutes per voice session, max 10 turns per guest widget session, max 50–100 public demo turns/day globally.
3. **Disable auto-recharge** on Twilio, OpenAI, and Deepgram, and set billing email alerts at 50% and 80% of your budget.
