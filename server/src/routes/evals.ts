import { workspaceEvals } from '../services/workspace_demos';
// ============================================================================
// VoiceAI - Automated Agent Testing & Batch Evals Routes
// ============================================================================

import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { evalEngine } from '../services/evals';
import { asyncHandler } from '../middleware/errorHandler';
import { workspaceId } from '../middleware/workspace';
import { getAgentById, ownsAgent } from './agents';
import { workspaceRateLimit } from '../middleware/rateLimit';
import { runLiveAgentEval } from '../services/live_evals';

const router = Router();

// GET all test suites
router.get(
  '/suites',
  asyncHandler(async (req: Request, res: Response) => {
    const suites = workspaceEvals(req).listSuites();
    res.json({
      success: true,
      suites,
    });
  })
);

// GET single test suite by ID
router.get(
  '/suites/:id',
  asyncHandler(async (req: Request, res: Response) => {
    const suite = workspaceEvals(req).getSuite(req.params.id);
    if (!suite) {
      return res.status(404).json({ success: false, error: 'Test suite not found' });
    }
    res.json({ success: true, suite });
  })
);

// GET all evaluation runs
router.get(
  '/runs',
  asyncHandler(async (req: Request, res: Response) => {
    const runs = workspaceEvals(req).listRuns();
    res.json({
      success: true,
      count: runs.length,
      runs,
    });
  })
);

// GET single run details & scorecard
router.get(
  '/runs/:id',
  asyncHandler(async (req: Request, res: Response) => {
    const run = workspaceEvals(req).getRun(req.params.id);
    if (!run) {
      return res.status(404).json({ success: false, error: 'Run record not found' });
    }
    res.json({ success: true, run });
  })
);

// POST execute batch evaluation run
router.post(
  '/run',
  asyncHandler(async (req: Request, res: Response) => {
    const { suite_id, agent_id, agent_name } = req.body;
    if (!suite_id) {
      return res.status(400).json({ success: false, error: 'suite_id is required' });
    }

    const runRecord = await workspaceEvals(req).executeEvaluationRun({
      suite_id,
      agent_id: agent_id || 'agent_support',
      agent_name: agent_name || 'Maya',
    });

    res.status(201).json({
      success: true,
      run: runRecord,
    });
  })
);

const liveEvalSchema = z.object({
  agent_id: z.string().min(1).max(120),
  cases: z.array(z.object({
    prompt: z.string().trim().min(1).max(1000),
    expected_keywords: z.array(z.string().trim().min(1).max(120)).max(10).optional(),
    require_grounding: z.boolean().optional(),
    max_latency_ms: z.number().min(500).max(60000).optional(),
  })).min(1).max(5),
});

// POST execute real live agent evaluation against actual LLM + Hybrid RAG
router.post(
  '/run-live',
  workspaceRateLimit({ name: 'live_eval', maxRequests: 10, windowMs: 60_000 }),
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = liveEvalSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ success: false, error: parsed.error.issues[0]?.message || 'Invalid live evaluation request.' });
    }
    const workspace = workspaceId(req) || 'default';
    if (!ownsAgent(req, parsed.data.agent_id)) {
      return res.status(404).json({ success: false, error: 'Agent not found in this workspace.' });
    }
    const agent = getAgentById(parsed.data.agent_id)!;
    const evaluation = await runLiveAgentEval(workspace, agent, parsed.data.cases);
    res.status(201).json({ success: true, evaluation });
  })
);

export default router;
