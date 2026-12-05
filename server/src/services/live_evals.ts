import crypto from 'crypto';
import { AgentRecord } from '../models/agent.model';
import { closeConversation, conversationTurn, createConversation, findConversation } from './conversations';

export interface LiveEvalCase {
  prompt: string;
  expected_keywords?: string[];
  require_grounding?: boolean;
  max_latency_ms?: number;
}

export interface LiveEvalCaseResult {
  prompt: string;
  reply: string;
  sources: string[];
  latency_ms: number;
  checks: {
    facts_passed: boolean;
    grounding_passed: boolean;
    conciseness_passed: boolean;
    latency_passed: boolean;
  };
  score_pct: number;
  passed: boolean;
  error?: string;
}

export interface LiveEvalRunResult {
  id: string;
  agent_id: string;
  agent_name: string;
  llm_model: string;
  runtime_mode: string;
  created_at: number;
  passed_cases: number;
  total_cases: number;
  overall_score_pct: number;
  avg_latency_ms: number;
  results: LiveEvalCaseResult[];
}

export function evaluateLiveReply(
  reply: string,
  sources: string[],
  latencyMs: number,
  criteria: LiveEvalCase
): Omit<LiveEvalCaseResult, 'prompt' | 'reply' | 'sources' | 'latency_ms'> {
  const clean = (value: string) => value.toLowerCase().replace(/[\u2010-\u2015\u00a0\u202f-]+/g, ' ').replace(/\s+/g, ' ').trim();
  const normalized = clean(reply);
  const keywords = (criteria.expected_keywords || []).map(clean).filter(Boolean);
  const facts_passed = keywords.length === 0 || keywords.every(k => normalized.includes(k));
  const grounding_passed = criteria.require_grounding ? sources.length > 0 : true;
  const wordCount = reply.trim() ? reply.trim().split(/\s+/).length : 0;
  const hasMarkdownNoise = /```|^[\s]*[-*]\s+/m.test(reply);
  const conciseness_passed = wordCount > 0 && wordCount <= 80 && !hasMarkdownNoise;
  const maxLatency = criteria.max_latency_ms ?? 12000;
  const latency_passed = latencyMs <= maxLatency;

  const checks = { facts_passed, grounding_passed, conciseness_passed, latency_passed };
  const passedCount = Object.values(checks).filter(Boolean).length;
  const score_pct = Math.round((passedCount / 4) * 100);
  const passed = facts_passed && grounding_passed && conciseness_passed;

  return { checks, score_pct, passed };
}

export async function runLiveAgentEval(
  workspace: string,
  agent: AgentRecord,
  cases: LiveEvalCase[]
): Promise<LiveEvalRunResult> {
  const boundedCases = cases.slice(0, 5);
  const created = createConversation(workspace, agent, { saveHistory: false, enableTools: false, browserSpeech: true });
  const results: LiveEvalCaseResult[] = [];

  try {
    const session = findConversation(workspace, created.session_id);
    if (!session) throw new Error('Could not initialize evaluation session.');

    for (const testCase of boundedCases) {
      const started = Date.now();
      let reply = '';
      let sources: string[] = [];
      let processingMs = 0;

      try {
        for await (const event of conversationTurn(session, testCase.prompt)) {
          if (event.type === 'complete') {
            reply = event.output || '';
            sources = (event.sources || []).map(s => s.title);
            processingMs = Math.round(event.metrics?.processing_ms || 0);
          }
        }
        const latencyMs = processingMs || (Date.now() - started);
        const graded = evaluateLiveReply(reply, sources, latencyMs, testCase);
        results.push({
          prompt: testCase.prompt,
          reply,
          sources,
          latency_ms: latencyMs,
          ...graded,
        });
      } catch (err) {
        const latencyMs = Date.now() - started;
        results.push({
          prompt: testCase.prompt,
          reply: '',
          sources: [],
          latency_ms: latencyMs,
          checks: { facts_passed: false, grounding_passed: false, conciseness_passed: false, latency_passed: false },
          score_pct: 0,
          passed: false,
          error: err instanceof Error ? err.message : 'Evaluation turn failed.',
        });
      }
    }
  } finally {
    closeConversation(workspace, created.session_id);
  }

  const passed_cases = results.filter(r => r.passed).length;
  const overall_score_pct = results.length ? Math.round(results.reduce((sum, r) => sum + r.score_pct, 0) / results.length) : 0;
  const avg_latency_ms = results.length ? Math.round(results.reduce((sum, r) => sum + r.latency_ms, 0) / results.length) : 0;

  return {
    id: `live_eval_${crypto.randomUUID().slice(0, 8)}`,
    agent_id: agent.id,
    agent_name: agent.name,
    llm_model: agent.llm_model,
    runtime_mode: created.runtime_mode,
    created_at: Date.now(),
    passed_cases,
    total_cases: results.length,
    overall_score_pct,
    avg_latency_ms,
    results,
  };
}
