import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/errorHandler';
import { requireWorkspace, sameOrigin, workspaceId } from '../middleware/workspace';
import { ownsAgent } from './agents';
import { deleteCalcomConfig, fetchCalcomSlots, getCalcomPublicConfig, saveCalcomConfig } from '../services/calcom';

const router = Router();
router.use(requireWorkspace, sameOrigin);

const saveSchema = z.object({
  api_key: z.string().trim().min(8, 'Enter a valid Cal.com API key.').max(300),
  event_type_id: z.coerce.number().int().positive('Event Type ID must be a positive number.'),
  time_zone: z.string().trim().min(2).max(80).default('Asia/Kolkata'),
});

// Per-agent Cal.com routes (each agent has its own isolated client calendar credentials)
router.get('/agents/:agentId', (req: Request, res: Response) => {
  if (!ownsAgent(req, req.params.agentId)) return res.status(404).json({ success: false, error: { message: 'Agent not found in this workspace.' } });
  res.json({ success: true, calcom: getCalcomPublicConfig(workspaceId(req)!, req.params.agentId) });
});

router.put('/agents/:agentId', asyncHandler(async (req: Request, res: Response) => {
  if (!ownsAgent(req, req.params.agentId)) return res.status(404).json({ success: false, error: { message: 'Agent not found in this workspace.' } });
  const parsed = saveSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ success: false, error: { message: parsed.error.issues[0]?.message || 'Invalid Cal.com configuration.' } });
  }
  const saved = await saveCalcomConfig(workspaceId(req)!, req.params.agentId, parsed.data);
  res.json({ success: true, calcom: saved });
}));

router.delete('/agents/:agentId', asyncHandler(async (req: Request, res: Response) => {
  if (!ownsAgent(req, req.params.agentId)) return res.status(404).json({ success: false, error: { message: 'Agent not found in this workspace.' } });
  await deleteCalcomConfig(workspaceId(req)!, req.params.agentId);
  res.json({ success: true, calcom: getCalcomPublicConfig(workspaceId(req)!, req.params.agentId) });
}));

router.post('/agents/:agentId/test', asyncHandler(async (req: Request, res: Response) => {
  if (!ownsAgent(req, req.params.agentId)) return res.status(404).json({ success: false, error: { message: 'Agent not found in this workspace.' } });
  try {
    const result = await fetchCalcomSlots(workspaceId(req)!, req.params.agentId, req.body?.start_date, req.body?.end_date);
    res.json({ success: true, result });
  } catch (err: any) {
    const status = err?.message === 'CALCOM_NOT_CONFIGURED' ? 400 : 502;
    const message = err?.message === 'CALCOM_NOT_CONFIGURED'
      ? 'Save this agent’s Cal.com API key and Event Type ID first.'
      : (err?.response?.data?.error?.message || err?.response?.data?.message || err?.message || 'Could not reach Cal.com API.');
    res.status(status).json({ success: false, error: { message: String(message) } });
  }
}));

// Legacy workspace-level fallback
router.get('/config', (req: Request, res: Response) => {
  res.json({ success: true, calcom: getCalcomPublicConfig(workspaceId(req)!, 'default') });
});

export default router;
