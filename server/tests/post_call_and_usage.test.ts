import { buildHeuristicAnalysis, buildHistoryCsv } from '../src/services/post_call_analysis';
import { computeWorkspaceUsage } from '../src/services/usage_metering';
import type { ConversationRecord } from '../src/services/conversation_history';

describe('Post-call AI analysis, CSV export & workspace usage metering', () => {
  test('extracts sentiment, resolution, lead contact fields, and action items deterministically', () => {
    const analysis = buildHeuristicAnalysis({
      id: 'conv_1',
      agent_name: 'Maya',
      channel: 'phone',
      status: 'ended',
      messages: [
        { role: 'assistant', text: 'Hello! How can I help you today?', timestamp: 1000 },
        { role: 'user', text: 'Hi, my name is Aarav Sharma. My email is aarav@example.com and phone is +919876543210. Thanks, this was super helpful!', timestamp: 2000 },
        { role: 'assistant', text: 'Your appointment is booked for tomorrow at 11 AM.', timestamp: 3000 },
      ],
      tool_events: [
        { name: 'calcom_book_meeting', status: 'completed', result: '{"booked":true}', timestamp: 2500 },
      ],
    });

    expect(analysis.sentiment).toBe('positive');
    expect(analysis.resolution).toBe('resolved');
    expect(analysis.extracted_fields.caller_name).toBe('Aarav Sharma');
    expect(analysis.extracted_fields.caller_email).toBe('aarav@example.com');
    expect(analysis.extracted_fields.caller_phone).toBe('+919876543210');
    expect(analysis.extracted_fields.action_items.length).toBeGreaterThan(0);
    expect(analysis.summary).toContain('Maya');
  });

  test('marks escalated and negative calls accurately', () => {
    const analysis = buildHeuristicAnalysis({
      id: 'conv_2',
      agent_name: 'Maya',
      status: 'ended',
      messages: [
        { role: 'user', text: 'This is terrible and broken. Please transfer me to a human supervisor right now.', timestamp: 1000 },
      ],
    });
    expect(analysis.sentiment).toBe('negative');
    expect(analysis.resolution).toBe('escalated');
  });

  test('builds RFC-4180 CSV and neutralizes spreadsheet formula injection', () => {
    const csv = buildHistoryCsv([
      {
        id: 'conv_csv_1',
        agent_name: 'Maya',
        channel: 'phone',
        status: 'ended',
        started_at: 1_700_000_000_000,
        updated_at: 1_700_000_060_000,
        messages: [{ role: 'user', text: 'hello' }],
        analysis: {
          summary: '=CMD("calc"), "quoted" summary',
          sentiment: 'positive',
          resolution: 'resolved',
          intent: '+1+1',
          extracted_fields: { caller_name: 'Rakesh', action_items: ['Follow up'] },
          analyzed_at: 1_700_000_061_000,
          mode: 'heuristic',
        },
      },
    ]);

    const lines = csv.split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('call_id,agent_name,channel');
    // Leading '=' and '+' must be escaped with leading single quote
    expect(lines[1]).toContain(`"'=CMD(""calc""), ""quoted"" summary"`);
    expect(lines[1]).toContain("'+1+1");
  });

  test('computes per-workspace voice minutes, INR/USD unit economics, P50 latency, and resolution rate', () => {
    const now = Date.now();
    const records: ConversationRecord[] = [
      {
        id: 'c1',
        workspace_id: 'ws_1',
        agent_id: 'a1',
        agent_name: 'Maya',
        channel: 'phone',
        started_at: now - 120_000,
        updated_at: now,
        status: 'ended',
        runtime_mode: 'live',
        processing_ms: 850,
        messages: [
          { role: 'user', text: 'Hello', timestamp: now - 110_000 },
          { role: 'assistant', text: 'Hi there', timestamp: now - 108_000 },
        ],
        turn_outcomes: [
          {
            id: 't1',
            input: 'Hello',
            output: 'Hi there',
            status: 'completed',
            timestamp: now - 108_000,
            tool_events: [],
            timing: { retrieval_ms: 10, model_first_text_ms: 400, first_speech_segment_ms: 520, total_ms: 900 },
          },
        ],
        analysis: {
          summary: 'Resolved caller query.',
          sentiment: 'positive',
          resolution: 'resolved',
          intent: 'Greeting',
          extracted_fields: { action_items: [] },
          analyzed_at: now,
          mode: 'heuristic',
        },
      },
      {
        id: 'c2',
        workspace_id: 'ws_1',
        agent_id: 'a1',
        agent_name: 'Maya',
        channel: 'playground',
        started_at: now - 60_000,
        updated_at: now,
        status: 'ended',
        runtime_mode: 'live',
        processing_ms: 1200,
        messages: [
          { role: 'user', text: 'Issue', timestamp: now - 55_000 },
          { role: 'assistant', text: 'Checking', timestamp: now - 53_000 },
        ],
        turn_outcomes: [
          {
            id: 't2',
            input: 'Issue',
            output: 'Checking',
            status: 'completed',
            timestamp: now - 53_000,
            tool_events: [],
            timing: { retrieval_ms: 15, model_first_text_ms: 600, first_speech_segment_ms: 750, total_ms: 1300 },
          },
        ],
        analysis: {
          summary: 'Needs follow-up.',
          sentiment: 'negative',
          resolution: 'follow_up_needed',
          intent: 'Issue',
          extracted_fields: { action_items: ['Call back'] },
          analyzed_at: now,
          mode: 'heuristic',
        },
      },
    ];

    const usage = computeWorkspaceUsage(records);
    expect(usage.total_calls).toBe(2);
    expect(usage.phone_calls).toBe(1);
    expect(usage.web_calls).toBe(1);
    expect(usage.total_minutes).toBe(3);
    expect(usage.estimated_cost_inr).toBeGreaterThan(0);
    expect(usage.avg_cost_per_min_inr).toBeGreaterThan(0);
    expect(usage.p50_turn_latency_ms).toBe(900);
    expect(usage.resolution_rate_pct).toBe(50);
    expect(usage.sentiment).toEqual({ positive: 1, neutral: 0, negative: 1 });
  });
});
