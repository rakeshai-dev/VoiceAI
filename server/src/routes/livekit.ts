import crypto from 'crypto';
import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/errorHandler';
import { requireWorkspace, sameOrigin, workspaceId } from '../middleware/workspace';
import { getAgentById, ownsAgent } from './agents';
import { createLiveKitRoomToken, dialLiveKitSipCall, listLiveKitSipTrunks, livekitStatus } from '../services/livekit';

const router = Router();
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

router.post('/sip/call', asyncHandler(async (req: Request, res: Response) => {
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

  const roomName = `sip_${workspace.slice(0, 8)}_${crypto.randomUUID().slice(0, 8)}`;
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

export default router;
