import { executeSignedWebhook, isSafeWebhookUrl, signWebhookPayload } from '../src/services/webhook_tool';
import { evaluateLiveReply } from '../src/services/live_evals';

describe('Step 2.6: SSRF-safe HMAC Webhooks & Real Live Evals', () => {
  test('blocks non-HTTPS and private/internal SSRF URLs while allowing public HTTPS', () => {
    expect(isSafeWebhookUrl('https://hooks.example.com/voiceai')).toBe(true);
    expect(isSafeWebhookUrl('http://hooks.example.com/voiceai')).toBe(false);
    expect(isSafeWebhookUrl('https://localhost/admin')).toBe(false);
    expect(isSafeWebhookUrl('https://127.0.0.1:8000/api')).toBe(false);
    expect(isSafeWebhookUrl('https://169.254.169.254/latest/meta-data')).toBe(false);
    expect(isSafeWebhookUrl('https://10.0.0.5/internal')).toBe(false);
    expect(isSafeWebhookUrl('https://192.168.1.10/hook')).toBe(false);
  });

  test('signs outbound webhook payload with HMAC-SHA256 and retries once on 5xx', async () => {
    let calls = 0;
    let capturedHeaders: Record<string, string> = {};
    let capturedBody = '';

    const result = await executeSignedWebhook({
      url: 'https://hooks.example.com/booking',
      toolName: 'sync_crm',
      args: { customer: 'Rakesh' },
      workspaceId: 'ws_1',
      agentId: 'agent_1',
      secret: 'unit_test_webhook_secret',
      sender: async (_url, body, headers) => {
        calls++;
        capturedHeaders = headers;
        capturedBody = body;
        if (calls === 1) return { status: 503, data: { error: 'temporary' } };
        return { status: 200, data: { ok: true, id: 'evt_123' } };
      },
    });

    expect(calls).toBe(2);
    expect(result.attempts).toBe(2);
    expect(result.http_status).toBe(200);
    expect(result.signed).toBe(true);
    const expectedSig = signWebhookPayload(capturedBody, capturedHeaders['X-VoiceAI-Timestamp'], 'unit_test_webhook_secret');
    expect(capturedHeaders['X-VoiceAI-Signature']).toBe(expectedSig);
  });

  test('grades live agent replies on facts, RAG grounding, conciseness, and latency SLA', () => {
    const good = evaluateLiveReply(
      'All orders include a 45-day refund and we are open Monday to Friday.',
      ['Acme Support Policy'],
      1800,
      { prompt: 'money back?', expected_keywords: ['45-day', 'monday'], require_grounding: true, max_latency_ms: 5000 }
    );
    expect(good.passed).toBe(true);
    expect(good.score_pct).toBe(100);

    const bad = evaluateLiveReply(
      'I am not sure about that.',
      [],
      6500,
      { prompt: 'money back?', expected_keywords: ['45-day'], require_grounding: true, max_latency_ms: 5000 }
    );
    expect(bad.passed).toBe(false);
    expect(bad.checks.facts_passed).toBe(false);
    expect(bad.checks.grounding_passed).toBe(false);
    expect(bad.checks.latency_passed).toBe(false);
  });
});
