import axios from 'axios';
import { z } from 'zod';
import config from '../config';

export const postCallAnalysisSchema = z.object({
  summary: z.string().min(1).max(1200),
  sentiment: z.enum(['positive', 'neutral', 'negative']),
  resolution: z.enum(['resolved', 'follow_up_needed', 'escalated', 'abandoned']),
  intent: z.string().max(200),
  extracted_fields: z.object({
    caller_name: z.string().max(120).optional(),
    caller_email: z.string().max(160).optional(),
    caller_phone: z.string().max(40).optional(),
    action_items: z.array(z.string().max(240)).max(8),
  }),
  analyzed_at: z.number(),
  mode: z.enum(['llm', 'heuristic']),
});

export type PostCallAnalysis = z.infer<typeof postCallAnalysisSchema>;

export interface AnalyzableConversation {
  id: string;
  agent_name: string;
  channel?: 'playground' | 'widget' | 'phone';
  status: 'active' | 'ended';
  messages: Array<{ role: 'user' | 'assistant'; text: string; timestamp: number }>;
  tool_events?: Array<{ name: string; status: 'completed' | 'error'; result: string; timestamp: number }>;
}

const POSITIVE_WORDS = /\b(thank|thanks|great|awesome|perfect|helpful|wonderful|booked|confirmed|appreciate|dhanyavaad|shukriya|badhiya)\b/i;
const NEGATIVE_WORDS = /\b(angry|frustrated|terrible|worst|horrible|broken|refund|cancel|complaint|useless|bad|pathetic|issue|problem|not working)\b/i;
const ESCALATION_WORDS = /\b(manager|supervisor|human|escalate|agent please|transfer|legal|complaint)\b/i;

function extractStructuredFields(userText: string, fullText: string, toolEvents: AnalyzableConversation['tool_events']) {
  const emailMatch = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i.exec(userText);
  const phoneMatch = /(?:\+91[\s-]?)?[6-9]\d{9}\b|\+[1-9]\d{8,14}\b/.exec(userText);
  const nameMatch = /\b(?:my name is|i am|i'm|this is|call me)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\b/.exec(userText);

  const actionItems: string[] = [];
  if (toolEvents?.some(t => t.name.includes('book') && t.status === 'completed')) {
    actionItems.push('Confirm calendar booking details with caller');
  }
  if (ESCALATION_WORDS.test(userText)) {
    actionItems.push('Assign conversation to human specialist for follow-up');
  }
  if (/\b(call back|callback|follow up|email me|send me)\b/i.test(fullText)) {
    actionItems.push('Send requested follow-up information to caller');
  }

  return {
    ...(nameMatch?.[1] ? { caller_name: nameMatch[1].trim() } : {}),
    ...(emailMatch?.[0] ? { caller_email: emailMatch[0].toLowerCase() } : {}),
    ...(phoneMatch?.[0] ? { caller_phone: phoneMatch[0].replace(/\s+/g, '') } : {}),
    action_items: actionItems.slice(0, 5),
  };
}

export function buildHeuristicAnalysis(record: AnalyzableConversation): PostCallAnalysis {
  const userMessages = record.messages.filter(m => m.role === 'user').map(m => m.text.trim()).filter(Boolean);
  const assistantMessages = record.messages.filter(m => m.role === 'assistant').map(m => m.text.trim()).filter(Boolean);
  const userText = userMessages.join(' ');
  const fullText = record.messages.map(m => m.text).join(' ');

  if (userMessages.length === 0) {
    return postCallAnalysisSchema.parse({
      summary: `Session with ${record.agent_name} ended before the caller spoke.`,
      sentiment: 'neutral',
      resolution: 'abandoned',
      intent: 'No caller input',
      extracted_fields: { action_items: [] },
      analyzed_at: Date.now(),
      mode: 'heuristic',
    });
  }

  const posHits = (userText.match(new RegExp(POSITIVE_WORDS.source, 'gi')) || []).length;
  const negHits = (userText.match(new RegExp(NEGATIVE_WORDS.source, 'gi')) || []).length;
  const sentiment: PostCallAnalysis['sentiment'] =
    negHits > posHits ? 'negative' : posHits > 0 ? 'positive' : 'neutral';

  const escalated = ESCALATION_WORDS.test(userText) || (record.tool_events || []).some(t => t.name.includes('transfer'));
  const hasToolError = (record.tool_events || []).some(t => t.status === 'error');
  const resolution: PostCallAnalysis['resolution'] = escalated
    ? 'escalated'
    : hasToolError || sentiment === 'negative'
      ? 'follow_up_needed'
      : 'resolved';

  const firstQuestion = userMessages[0].slice(0, 140);
  const lastReply = (assistantMessages.at(-1) || '').slice(0, 180);
  const summary = lastReply
    ? `Caller asked about "${firstQuestion}". ${record.agent_name} responded across ${userMessages.length} turn${userMessages.length === 1 ? '' : 's'} and concluded: "${lastReply}".`
    : `Caller asked about "${firstQuestion}" across ${userMessages.length} turn${userMessages.length === 1 ? '' : 's'} with ${record.agent_name}.`;

  return postCallAnalysisSchema.parse({
    summary: summary.slice(0, 1000),
    sentiment,
    resolution,
    intent: firstQuestion.slice(0, 160),
    extracted_fields: extractStructuredFields(userText, fullText, record.tool_events),
    analyzed_at: Date.now(),
    mode: 'heuristic',
  });
}

export async function analyzeConversation(record: AnalyzableConversation): Promise<PostCallAnalysis> {
  const heuristic = buildHeuristicAnalysis(record);
  const userMessages = record.messages.filter(m => m.role === 'user');
  if (userMessages.length === 0 || process.env.NODE_ENV === 'test') {
    return heuristic;
  }

  const useOpenRouter = Boolean(config.apiKeys.openrouter);
  const useOpenAI = Boolean(config.apiKeys.openai);
  if (!useOpenRouter && !useOpenAI) {
    return heuristic;
  }

  const transcript = record.messages
    .slice(-24)
    .map(m => `${m.role === 'user' ? 'Caller' : record.agent_name}: ${m.text}`)
    .join('\n');

  const endpoint = useOpenRouter
    ? 'https://openrouter.ai/api/v1/chat/completions'
    : 'https://api.openai.com/v1/chat/completions';
  const apiKey = useOpenRouter ? config.apiKeys.openrouter : config.apiKeys.openai;
  const model = useOpenRouter ? 'openrouter/free' : 'gpt-4o-mini';

  try {
    const res = await axios.post(
      endpoint,
      {
        model,
        temperature: 0.1,
        max_tokens: 320,
        messages: [
          {
            role: 'system',
            content:
              'Return ONLY valid JSON with keys: summary (1-2 concise sentences), sentiment ("positive"|"neutral"|"negative"), resolution ("resolved"|"follow_up_needed"|"escalated"|"abandoned"), intent (short phrase), extracted_fields ({ caller_name?, caller_email?, caller_phone?, action_items: string[] }). No markdown fences.',
          },
          { role: 'user', content: `Analyze this voice call transcript:\n\n${transcript}` },
        ],
      },
      {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          ...(useOpenRouter ? { 'HTTP-Referer': 'https://voiceai.local', 'X-Title': 'VoiceAI Post-Call Analysis' } : {}),
        },
        timeout: 12000,
      }
    );

    const raw = String(res.data?.choices?.[0]?.message?.content || '').trim();
    const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    const parsedJson = JSON.parse(cleaned);
    return postCallAnalysisSchema.parse({
      summary: String(parsedJson.summary || heuristic.summary).slice(0, 1000),
      sentiment: ['positive', 'neutral', 'negative'].includes(parsedJson.sentiment) ? parsedJson.sentiment : heuristic.sentiment,
      resolution: ['resolved', 'follow_up_needed', 'escalated', 'abandoned'].includes(parsedJson.resolution)
        ? parsedJson.resolution
        : heuristic.resolution,
      intent: String(parsedJson.intent || heuristic.intent).slice(0, 180),
      extracted_fields: {
        caller_name: parsedJson.extracted_fields?.caller_name || heuristic.extracted_fields.caller_name,
        caller_email: parsedJson.extracted_fields?.caller_email || heuristic.extracted_fields.caller_email,
        caller_phone: parsedJson.extracted_fields?.caller_phone || heuristic.extracted_fields.caller_phone,
        action_items: Array.isArray(parsedJson.extracted_fields?.action_items)
          ? parsedJson.extracted_fields.action_items.map((x: unknown) => String(x)).filter(Boolean).slice(0, 6)
          : heuristic.extracted_fields.action_items,
      },
      analyzed_at: Date.now(),
      mode: 'llm',
    });
  } catch {
    return heuristic;
  }
}

function csvCell(value: unknown): string {
  let str = value === null || value === undefined ? '' : String(value);
  // Prevent CSV formula injection in Excel/Sheets
  if (/^[=+\-@\t\r]/.test(str)) str = `'${str}`;
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildHistoryCsv(
  records: Array<{
    id: string;
    agent_name: string;
    channel?: string;
    status: string;
    started_at: number;
    updated_at: number;
    messages: Array<{ role: string; text: string }>;
    analysis?: PostCallAnalysis;
  }>
): string {
  const headers = [
    'call_id',
    'agent_name',
    'channel',
    'status',
    'started_at_iso',
    'duration_sec',
    'messages_count',
    'sentiment',
    'resolution',
    'intent',
    'caller_name',
    'caller_email',
    'caller_phone',
    'summary',
    'action_items',
  ];
  const rows = records.map(r => {
    const durationSec = Math.max(0, Math.round((r.updated_at - r.started_at) / 1000));
    const a = r.analysis;
    return [
      r.id,
      r.agent_name,
      r.channel || 'playground',
      r.status,
      new Date(r.started_at).toISOString(),
      durationSec,
      r.messages.length,
      a?.sentiment || '',
      a?.resolution || '',
      a?.intent || '',
      a?.extracted_fields.caller_name || '',
      a?.extracted_fields.caller_email || '',
      a?.extracted_fields.caller_phone || '',
      a?.summary || '',
      (a?.extracted_fields.action_items || []).join('; '),
    ].map(csvCell).join(',');
  });
  return [headers.join(','), ...rows].join('\n');
}
