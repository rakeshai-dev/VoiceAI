import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import {
  type JobContext,
  type JobProcess,
  ServerOptions,
  cli,
  defineAgent,
  voice,
} from '@livekit/agents';
import * as cartesia from '@livekit/agents-plugin-cartesia';
import * as deepgram from '@livekit/agents-plugin-deepgram';
import * as openai from '@livekit/agents-plugin-openai';
import * as silero from '@livekit/agents-plugin-silero';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load root VoiceAI .env so LIVEKIT_*, DEEPGRAM_API_KEY, CARTESIA_API_KEY, PORT are shared.
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const DEFAULT_CARTESIA_VOICE = 'a0e99841-438c-4a64-b679-ae501e7d6091';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function voiceAiApiBase(): string {
  const configured = process.env.VOICEAI_API_URL?.trim();
  if (configured) return configured.replace(/\/+$/, '');
  const port = process.env.PORT || '8000';
  return `http://127.0.0.1:${port}`;
}

function normalizeDeepgramLanguage(lang?: string): string {
  const raw = (lang || 'en-IN').trim();
  if (!raw) return 'en-IN';
  // Deepgram nova-2 supports en-IN, hi, ta, te, kn, ml, mr, bn, gu, pa, multi
  if (/^en-IN$/i.test(raw)) return 'en-IN';
  const base = raw.split('-')[0].toLowerCase();
  if (base === 'od') return 'multi';
  return base || 'en-IN';
}

function normalizeCartesiaLanguage(lang?: string): string {
  const base = (lang || 'en').split('-')[0].toLowerCase();
  const supported = new Set(['en', 'hi', 'es', 'fr', 'de', 'pt', 'zh', 'ja', 'ko', 'it', 'nl', 'pl', 'ru', 'sv', 'tr']);
  return supported.has(base) ? base : 'en';
}

function tryParseJson(raw?: string): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

interface BridgeStartResponse {
  success: boolean;
  session_id: string;
  agent: {
    id: string;
    name: string;
    greeting: string;
    voice_id: string;
    default_language: string;
    llm_model: string;
  };
}

export default defineAgent({
  // Lazy-load Silero VAD inside entry() so 0.1 vCPU / 512MB free-tier hosts
  // don't time out prewarming ONNX models while idle.
  prewarm: async (_proc: JobProcess) => {
    // No-op on startup; Silero VAD loads on first live SIP call.
  },

  entry: async (ctx: JobContext) => {
    const apiSecret = process.env.LIVEKIT_API_SECRET || '';
    const apiBase = voiceAiApiBase();
    if (!apiSecret) {
      throw new Error('LIVEKIT_API_SECRET is required to authenticate with the VoiceAI bridge.');
    }

    await ctx.connect();
    const roomName = ctx.room.name || '';
    console.log(`[livekit-worker] Joined room: ${roomName}`);

    const participant = await ctx.waitForParticipant();
    const pMeta = tryParseJson(participant.metadata);
    const rMeta = tryParseJson(ctx.room.metadata);
    const agentIdHint = String(pMeta.agent_id || rMeta.agent_id || '').trim();
    const callerNumber = String(
      participant.attributes?.['sip.phoneNumber']
      || participant.attributes?.['sip.callerId']
      || ''
    ).trim();

    // 1. Start a live VoiceAI session (enables Agent Prompt, Hybrid RAG, Webhooks, Cal.com, & Call History)
    const startRes = await fetch(`${apiBase}/api/livekit/bridge/session/start`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiSecret}`,
      },
      body: JSON.stringify({
        agent_id: agentIdHint || undefined,
        room_name: roomName || undefined,
        caller_number: callerNumber || undefined,
      }),
    });

    if (!startRes.ok) {
      const errText = await startRes.text();
      throw new Error(`VoiceAI bridge session start failed (${startRes.status}): ${errText}`);
    }

    const started = (await startRes.json()) as BridgeStartResponse;
    const { session_id: sessionId, agent } = started;
    console.log(`[livekit-worker] Bridged call (${callerNumber || participant.identity}) -> Agent "${agent.name}" (${agent.id}), session ${sessionId}`);

    const cartesiaVoice = UUID_RE.test(agent.voice_id) ? agent.voice_id : DEFAULT_CARTESIA_VOICE;
    const sttLanguage = normalizeDeepgramLanguage(agent.default_language);
    const ttsLanguage = normalizeCartesiaLanguage(agent.default_language);

    const vad = (ctx.proc.userData.vad as silero.VAD | undefined) ?? (await silero.VAD.load());

    const session = new voice.AgentSession({
      vad,
      stt: new deepgram.STT({
        apiKey: process.env.DEEPGRAM_API_KEY,
        model: 'nova-2',
        language: sttLanguage,
      }),
      llm: new openai.LLM({
        model: agent.llm_model || 'voiceai-bridge',
        baseURL: `${apiBase}/api/livekit/bridge/session/${encodeURIComponent(sessionId)}`,
        apiKey: apiSecret,
      }),
      tts: new cartesia.TTS({
        apiKey: process.env.CARTESIA_API_KEY,
        model: 'sonic-2',
        voice: cartesiaVoice,
        language: ttsLanguage,
      }),
    });

    const phoneAgent = new voice.Agent({
      instructions: `You are ${agent.name}. Keep responses concise and natural for a live phone call.`,
    });

    ctx.addShutdownCallback(async () => {
      console.log(`[livekit-worker] Call ended for room ${roomName}; closing session ${sessionId}`);
      await fetch(`${apiBase}/api/livekit/bridge/session/${encodeURIComponent(sessionId)}/end`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiSecret}` },
      }).catch(() => undefined);
    });

    await session.start({
      agent: phoneAgent,
      room: ctx.room,
    });

    if (agent.greeting?.trim()) {
      session.say(agent.greeting.trim(), { allowInterruptions: true });
    }
  },
});

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  cli.runApp(new ServerOptions({
    agent: __filename,
    numIdleProcesses: 1,
    initializeProcessTimeout: 60_000,
    port: 0,
  }));
}
