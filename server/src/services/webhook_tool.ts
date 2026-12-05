import crypto from 'crypto';
import axios from 'axios';
import { performance } from 'perf_hooks';
import config from '../config';

const PRIVATE_IP_PATTERNS = [
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^0\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^::1$/i,
  /^fc/i,
  /^fd/i,
  /^fe80:/i,
];

/**
 * Validates that an outbound webhook URL uses HTTPS and does not target
 * localhost, link-local metadata services, or private RFC1918 networks.
 */
export function isSafeWebhookUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
      return false;
    }
    if (PRIVATE_IP_PATTERNS.some(rx => rx.test(host))) return false;
    return true;
  } catch {
    return false;
  }
}

export function signWebhookPayload(body: string, timestamp: string, secret: string): string {
  return 'sha256=' + crypto.createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
}

export interface WebhookResult {
  mode: 'live_webhook';
  external_request: true;
  url: string;
  http_status: number;
  signed: boolean;
  attempts: number;
  latency_ms: number;
  result: unknown;
}

export async function executeSignedWebhook(params: {
  url: string;
  toolName: string;
  args: Record<string, unknown>;
  workspaceId: string;
  agentId: string;
  signal?: AbortSignal;
  secret?: string;
  sender?: (url: string, body: string, headers: Record<string, string>, signal?: AbortSignal) => Promise<{ status: number; data: unknown }>;
}): Promise<WebhookResult> {
  if (!isSafeWebhookUrl(params.url)) {
    throw new Error('WEBHOOK_URL_BLOCKED: Only public HTTPS webhook URLs are permitted.');
  }

  const timestamp = String(Math.floor(Date.now() / 1000));
  const payload = JSON.stringify({
    event: 'voiceai.tool.call',
    tool: params.toolName,
    workspace_id: params.workspaceId,
    agent_id: params.agentId,
    arguments: params.args,
    timestamp: Number(timestamp),
  });
  const signingSecret = params.secret || process.env.VOICEAI_WEBHOOK_SECRET || config.jwt.secret;
  const signature = signWebhookPayload(payload, timestamp, signingSecret);

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'VoiceAI-Webhook/1.0',
    'X-VoiceAI-Timestamp': timestamp,
    'X-VoiceAI-Signature': signature,
  };

  const start = performance.now();
  const send = params.sender || (async (url, body, hdrs, signal) => {
    const res = await axios.post(url, body, { headers: hdrs, timeout: 8000, signal, maxContentLength: 32000, validateStatus: () => true });
    return { status: res.status, data: res.data };
  });

  let attempts = 0;
  let lastError: unknown;
  while (attempts < 2) {
    attempts++;
    if (params.signal?.aborted) throw new Error('TURN_CANCELLED');
    try {
      const response = await send(params.url, payload, headers, params.signal);
      if (response.status >= 500 && attempts < 2) {
        await new Promise(r => setTimeout(r, 250));
        continue;
      }
      if (response.status < 200 || response.status >= 300) {
        throw new Error(`WEBHOOK_HTTP_${response.status}`);
      }
      return {
        mode: 'live_webhook',
        external_request: true,
        url: params.url,
        http_status: response.status,
        signed: true,
        attempts,
        latency_ms: Math.round(performance.now() - start),
        result: response.data,
      };
    } catch (err) {
      lastError = err;
      if (params.signal?.aborted) throw new Error('TURN_CANCELLED');
      if (attempts < 2 && !(err instanceof Error && err.message.startsWith('WEBHOOK_HTTP_4'))) {
        await new Promise(r => setTimeout(r, 250));
        continue;
      }
      throw lastError;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('WEBHOOK_FAILED');
}
