import { ConversationRecord } from './conversation_history';

// Transparent India-first unit economics (per minute, USD & INR @ ₹85/$)
const USD_TO_INR = 85;
const COST_USD_PER_MIN = {
  deepgram_stt: 0.0043,   // Deepgram Nova streaming
  cartesia_tts: 0.0060,   // Cartesia Sonic WebSocket
  llm_openrouter: 0.0010, // Free / lightweight open-weight model blended
  sip_india: 0.0059,      // Edesy ₹0.50/min Indian +91 SIP
};

export interface WorkspaceUsageSummary {
  total_calls: number;
  phone_calls: number;
  web_calls: number;
  total_turns: number;
  total_minutes: number;
  monthly_quota_minutes: number;
  quota_used_pct: number;
  estimated_cost_inr: number;
  estimated_cost_usd: number;
  avg_cost_per_min_inr: number;
  p50_turn_latency_ms: number | null;
  sentiment: { positive: number; neutral: number; negative: number };
  resolution_rate_pct: number | null;
}

function estimateCallMinutes(record: ConversationRecord): number {
  const durationMs = Math.max(0, record.updated_at - record.started_at);
  if (durationMs > 5000 && durationMs < 2 * 3600_000) {
    return Math.max(0.25, durationMs / 60_000);
  }
  const turns = Math.max(1, record.turn_outcomes?.length || Math.ceil(record.messages.length / 2));
  return Math.max(0.25, turns * 0.35);
}

export function computeWorkspaceUsage(records: ConversationRecord[]): WorkspaceUsageSummary {
  const quotaMin = Math.max(10, Number(process.env.MONTHLY_MINUTE_QUOTA) || 500);
  let phoneCalls = 0;
  let webCalls = 0;
  let totalTurns = 0;
  let totalMinutes = 0;
  let totalCostUsd = 0;
  const latencies: number[] = [];
  const sentiment = { positive: 0, neutral: 0, negative: 0 };
  let analyzedCount = 0;
  let resolvedCount = 0;

  for (const r of records) {
    const isPhone = r.channel === 'phone';
    if (isPhone) phoneCalls++;
    else webCalls++;

    const mins = estimateCallMinutes(r);
    totalMinutes += mins;

    const turns = r.turn_outcomes?.length || Math.floor(r.messages.length / 2);
    totalTurns += turns;

    const perMinUsd =
      COST_USD_PER_MIN.deepgram_stt +
      COST_USD_PER_MIN.cartesia_tts +
      COST_USD_PER_MIN.llm_openrouter +
      (isPhone ? COST_USD_PER_MIN.sip_india : 0);
    totalCostUsd += mins * perMinUsd;

    for (const t of r.turn_outcomes || []) {
      const ms = t.timing?.total_ms ?? t.timing?.first_speech_segment_ms ?? t.timing?.model_first_text_ms;
      if (typeof ms === 'number' && Number.isFinite(ms)) latencies.push(ms);
    }

    if (r.analysis) {
      analyzedCount++;
      sentiment[r.analysis.sentiment]++;
      if (r.analysis.resolution === 'resolved') resolvedCount++;
    }
  }

  latencies.sort((a, b) => a - b);
  const p50 = latencies.length > 0 ? Math.round(latencies[Math.floor((latencies.length - 1) * 0.5)]) : null;
  const roundedMinutes = Math.round(totalMinutes * 10) / 10;
  const costUsd = Math.round(totalCostUsd * 1000) / 1000;
  const costInr = Math.round(totalCostUsd * USD_TO_INR * 100) / 100;
  const avgPerMinInr = roundedMinutes > 0 ? Math.round((costInr / roundedMinutes) * 100) / 100 : Math.round((COST_USD_PER_MIN.deepgram_stt + COST_USD_PER_MIN.cartesia_tts + COST_USD_PER_MIN.llm_openrouter) * USD_TO_INR * 100) / 100;

  return {
    total_calls: records.length,
    phone_calls: phoneCalls,
    web_calls: webCalls,
    total_turns: totalTurns,
    total_minutes: roundedMinutes,
    monthly_quota_minutes: quotaMin,
    quota_used_pct: Math.min(100, Math.round((roundedMinutes / quotaMin) * 1000) / 10),
    estimated_cost_inr: costInr,
    estimated_cost_usd: costUsd,
    avg_cost_per_min_inr: avgPerMinInr,
    p50_turn_latency_ms: p50,
    sentiment,
    resolution_rate_pct: analyzedCount > 0 ? Math.round((resolvedCount / analyzedCount) * 100) : null,
  };
}
