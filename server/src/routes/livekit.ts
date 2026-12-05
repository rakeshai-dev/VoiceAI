import crypto from 'crypto';
import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import config from '../config';
import { asyncHandler } from '../middleware/errorHandler';
import { requireWorkspace, sameOrigin, workspaceId } from '../middleware/workspace';
import { workspaceRateLimit } from '../middleware/rateLimit';
import { findAgentByIdOrPrefix, getAgentById, ownsAgent } from './agents';
import { attachLiveKitSipNumber, createLiveKitRoomToken, deleteLiveKitSipTrunk, dialLiveKitSipCall, listLiveKitSipTrunks, livekitStatus } from '../services/livekit';
import { closeConversation, conversationTurn, createConversation, findConversation, persistConversationStart } from '../services/conversations';

const router = Router();

// ---------------------------------------------------------------------------
// Internal Server-to-Server LiveKit Phone Bridge (authenticated via LIVEKIT_API_SECRET)
// Used by livekit-worker to bridge real +91 SIP calls to VoiceAI agents, RAG, Tools & History.
// ---------------------------------------------------------------------------
const bridgeSessions = new Map<string, string>(); // sessionId -> workspaceId

function timingSafeBearerMatch(header: string | undefined, expected: string): boolean {
  if (!expected || !header?.startsWith('Bearer ')) return false;
  const provided = header.slice('Bearer '.length).trim();
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function requireLiveKitBridgeSecret(req: Request, res: Response, next: NextFunction) {
  const secret = config.livekit.apiSecret;
  if (!secret) {
    return res.status(503).json({ success: false, error: { message: 'LiveKit bridge secret is not configured.' } });
  }
  if (!timingSafeBearerMatch(req.headers.authorization, secret)) {
    return res.status(401).json({ success: false, error: { message: 'Unauthorized LiveKit bridge request.' } });
  }
  next();
}

function parseAgentIdFromRoomName(roomName?: string): string {
  if (!roomName) return '';
  // Dispatch rule format: call_<agentId>_<randomSuffix>
  const match = /^call_([a-zA-Z0-9_-]+?)_[a-zA-Z0-9]+$/.exec(roomName.trim());
  return match ? match[1] : '';
}

function extractLatestUserText(messages: unknown): string {
  if (!Array.isArray(messages)) return '';
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (!msg || msg.role !== 'user') continue;
    if (typeof msg.content === 'string') return msg.content.trim();
    if (Array.isArray(msg.content)) {
      const text = msg.content
        .map((part: any) => (typeof part === 'string' ? part : typeof part?.text === 'string' ? part.text : ''))
        .join(' ')
        .trim();
      if (text) return text;
    }
  }
  return '';
}

const bridgeStartSchema = z.object({
  agent_id: z.string().trim().max(120).optional(),
  room_name: z.string().trim().max(160).optional(),
  caller_number: z.string().trim().max(60).optional(),
});

router.post('/bridge/session/start', requireLiveKitBridgeSecret, asyncHandler(async (req: Request, res: Response) => {
  const parsed = bridgeStartSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ success: false, error: { message: parsed.error.issues[0]?.message || 'Invalid bridge start request.' } });
  }
  const requestedId = parsed.data.agent_id || parseAgentIdFromRoomName(parsed.data.room_name);
  const agent = findAgentByIdOrPrefix(requestedId || 'agent_support');
  if (!agent) {
    return res.status(404).json({ success: false, error: { message: 'No VoiceAI agent found for this phone call.' } });
  }
  const ws = agent.workspace_id || 'default';
  const started = createConversation(ws, agent, {
    mode: 'live',
    saveHistory: true,
    enableTools: true,
    channel: 'phone',
    origin: parsed.data.caller_number ? `sip:${parsed.data.caller_number}` : parsed.data.room_name ? `livekit:${parsed.data.room_name}` : 'livekit:sip',
  });
  await persistConversationStart(ws, started.session_id);
  bridgeSessions.set(started.session_id, ws);

  res.status(201).json({
    success: true,
    session_id: started.session_id,
    agent: {
      id: agent.id,
      name: agent.name,
      greeting: agent.greeting,
      voice_id: agent.voice_id,
      default_language: agent.default_language || 'en-IN',
      llm_model: agent.llm_model,
    },
  });
}));

router.post('/bridge/session/:sessionId/chat/completions', requireLiveKitBridgeSecret, asyncHandler(async (req: Request, res: Response) => {
  const { sessionId } = req.params;
  const ws = bridgeSessions.get(sessionId);
  const session = ws ? findConversation(ws, sessionId) : undefined;
  if (!session) {
    return res.status(404).json({ error: { message: 'Active LiveKit bridge session not found.' } });
  }

  const userText = extractLatestUserText(req.body?.messages);
  if (!userText) {
    return res.status(400).json({ error: { message: 'No user message provided.' } });
  }

  const completionId = `chatcmpl_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
  const created = Math.floor(Date.now() / 1000);
  const model = session.agent.llm_model || 'voiceai-bridge';
  const stream = req.body?.stream !== false;
  const abort = new AbortController();
  req.on('close', () => abort.abort());

  if (stream) {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const writeChunk = (delta: Record<string, unknown>, finishReason: string | null = null) => {
      res.write(`data: ${JSON.stringify({
        id: completionId,
        object: 'chat.completion.chunk',
        created,
        model,
        choices: [{ index: 0, delta, finish_reason: finishReason }],
      })}\n\n`);
    };

    try {
      writeChunk({ role: 'assistant', content: '' }, null);
      for await (const event of conversationTurn(session, userText, abort)) {
        if (event.type === 'delta' && event.text) {
          writeChunk({ content: event.text }, null);
        } else if (event.type === 'error') {
          writeChunk({ content: 'Sorry, I ran into a temporary issue. Could you repeat that?' }, 'stop');
        }
      }
      writeChunk({}, 'stop');
      res.write('data: [DONE]\n\n');
    } catch {
      writeChunk({}, 'stop');
      res.write('data: [DONE]\n\n');
    } finally {
      res.end();
    }
    return;
  }

  let fullText = '';
  for await (const event of conversationTurn(session, userText, abort)) {
    if (event.type === 'delta' && event.text) fullText += event.text;
  }
  res.json({
    id: completionId,
    object: 'chat.completion',
    created,
    model,
    choices: [{ index: 0, message: { role: 'assistant', content: fullText }, finish_reason: 'stop' }],
  });
}));

router.post('/bridge/session/:sessionId/end', requireLiveKitBridgeSecret, asyncHandler(async (req: Request, res: Response) => {
  const { sessionId } = req.params;
  const ws = bridgeSessions.get(sessionId);
  bridgeSessions.delete(sessionId);
  const closed = ws ? closeConversation(ws, sessionId) : false;
  res.json({ success: true, closed });
}));

// ---------------------------------------------------------------------------
// Workspace-Authenticated LiveKit Cloud Management Routes
// ---------------------------------------------------------------------------
router.use(requireWorkspace, sameOrigin);

const tokenSchema = z.object({
  agent_id: z.string().min(1).max(120),
  participant_name: z.string().trim().min(1).max(80).optional(),
});

const sipCallSchema = z.object({
  agent_id: z.string().min(1).max(120),
  sip_trunk_id: z.string().trim().min(3).max(120),
  phone_number: z.string().trim().regex(/^\+[1-9]\d{7,14}$/, 'Use E.164 phone format like +919876543210 or +14155550199.'),
});

router.get('/status', asyncHandler(async (_req: Request, res: Response) => {
  const status = livekitStatus();
  const trunks = status.configured ? await listLiveKitSipTrunks() : { reachable: false, inbound: [], outbound: [] };
  res.json({ success: true, livekit: status, sip: trunks });
}));

router.post('/token', asyncHandler(async (req: Request, res: Response) => {
  const status = livekitStatus();
  if (!status.configured) {
    return res.status(503).json({ success: false, error: { message: 'LiveKit Cloud is not configured on the server.' } });
  }
  const parsed = tokenSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ success: false, error: { message: parsed.error.issues[0]?.message || 'Invalid token request.' } });
  }
  const workspace = workspaceId(req)!;
  if (!ownsAgent(req, parsed.data.agent_id)) {
    return res.status(404).json({ success: false, error: { message: 'Agent not found in this workspace.' } });
  }
  const agent = getAgentById(parsed.data.agent_id)!;

  const roomName = `voiceai_${workspace.slice(0, 8)}_${crypto.randomUUID().slice(0, 8)}`;
  const identity = `user_${(req as any).user?.id?.slice(0, 8) || crypto.randomUUID().slice(0, 8)}`;
  const issued = createLiveKitRoomToken({
    roomName,
    identity,
    name: parsed.data.participant_name || (req as any).user?.email || 'Workspace User',
    metadata: { workspace_id: workspace, agent_id: agent.id, agent_name: agent.name, llm_model: agent.llm_model, voice_id: agent.voice_id },
  });

  res.status(201).json({ success: true, ...issued, agent_id: agent.id, agent_name: agent.name });
}));

router.post('/sip/call', workspaceRateLimit({ name: 'sip_outbound_call', maxRequests: 20, windowMs: 60_000 }), asyncHandler(async (req: Request, res: Response) => {
  const status = livekitStatus();
  if (!status.configured) {
    return res.status(503).json({ success: false, error: { message: 'LiveKit Cloud is not configured on the server.' } });
  }
  const parsed = sipCallSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ success: false, error: { message: parsed.error.issues[0]?.message || 'Invalid SIP call request.' } });
  }
  const workspace = workspaceId(req)!;
  if (!ownsAgent(req, parsed.data.agent_id)) {
    return res.status(404).json({ success: false, error: { message: 'Agent not found in this workspace.' } });
  }
  const agent = getAgentById(parsed.data.agent_id)!;

  const roomName = `call_${agent.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48)}_${crypto.randomUUID().slice(0, 8)}`;
  try {
    const call = await dialLiveKitSipCall({
      sipTrunkId: parsed.data.sip_trunk_id,
      phoneNumber: parsed.data.phone_number,
      roomName,
      agentId: agent.id,
      agentName: agent.name,
    });
    res.status(201).json({ success: true, call });
  } catch (err: any) {
    const msg = err?.response?.data?.msg || err?.message || 'LiveKit SIP call failed.';
    res.status(502).json({ success: false, error: { message: String(msg) } });
  }
}));

const sipAttachSchema = z.object({
  phone_number: z.string().trim().regex(/^\+[1-9]\d{7,14}$/, 'Enter phone number in E.164 format, e.g. +918045678901.'),
  provider: z.string().trim().min(2).max(60).default('Edesy'),
  agent_id: z.string().min(1).max(120),
  sip_address: z.string().trim().max(200).optional().default(''),
  auth_username: z.string().trim().max(120).optional().default(''),
  auth_password: z.string().trim().max(200).optional().default(''),
});

router.post('/sip/attach', asyncHandler(async (req: Request, res: Response) => {
  const status = livekitStatus();
  if (!status.configured) {
    return res.status(503).json({ success: false, error: { message: 'LiveKit Cloud is not configured on the server.' } });
  }
  const parsed = sipAttachSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ success: false, error: { message: parsed.error.issues[0]?.message || 'Invalid SIP number details.' } });
  }
  const workspace = workspaceId(req)!;
  if (!ownsAgent(req, parsed.data.agent_id)) {
    return res.status(404).json({ success: false, error: { message: 'Agent not found in this workspace.' } });
  }
  const agent = getAgentById(parsed.data.agent_id)!;
  try {
    const attached = await attachLiveKitSipNumber({
      phoneNumber: parsed.data.phone_number,
      provider: parsed.data.provider,
      workspaceId: workspace,
      agentId: agent.id,
      agentName: agent.name,
      sipAddress: parsed.data.sip_address || undefined,
      authUsername: parsed.data.auth_username || undefined,
      authPassword: parsed.data.auth_password || undefined,
    });
    res.status(201).json({ success: true, attached });
  } catch (err: any) {
    const msg = err?.response?.data?.msg || err?.message || 'Could not attach SIP number in LiveKit Cloud.';
    res.status(502).json({ success: false, error: { message: String(msg) } });
  }
}));

router.delete('/sip/trunks/:trunkId', asyncHandler(async (req: Request, res: Response) => {
  const status = livekitStatus();
  if (!status.configured) {
    return res.status(503).json({ success: false, error: { message: 'LiveKit Cloud is not configured on the server.' } });
  }
  try {
    await deleteLiveKitSipTrunk(req.params.trunkId);
    res.json({ success: true });
  } catch (err: any) {
    const msg = err?.response?.data?.msg || err?.message || 'Could not remove SIP trunk.';
    res.status(502).json({ success: false, error: { message: String(msg) } });
  }
}));

export default router;
