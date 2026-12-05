import crypto from 'crypto';
import axios from 'axios';
import jwt from 'jsonwebtoken';
import config from '../config';

export interface LiveKitStatus {
  configured: boolean;
  url: string;
  http_url: string;
  sip_uri_hint: string;
}

export interface LiveKitTokenResult {
  url: string;
  room_name: string;
  identity: string;
  token: string;
  expires_in: number;
}

export interface SipTrunkSummary {
  sip_trunk_id: string;
  name: string;
  numbers: string[];
  address?: string;
}

function toHttpUrl(wsUrl: string): string {
  return wsUrl.replace(/^wss:\/\//i, 'https://').replace(/^ws:\/\//i, 'http://').replace(/\/+$/, '');
}

function toSipHost(wsUrl: string): string {
  try {
    const host = new URL(toHttpUrl(wsUrl)).host;
    return host.replace(/\.livekit\.cloud$/i, '.sip.livekit.cloud');
  } catch {
    return '';
  }
}

export function livekitStatus(): LiveKitStatus {
  const { url, apiKey, apiSecret } = config.livekit;
  const configured = Boolean(url && apiKey && apiSecret);
  return {
    configured,
    url: configured ? url : '',
    http_url: configured ? toHttpUrl(url) : '',
    sip_uri_hint: configured ? `sip:${toSipHost(url)}` : '',
  };
}

function signAdminSipToken(ttlSeconds = 60): string {
  const { apiKey, apiSecret } = config.livekit;
  if (!apiKey || !apiSecret) throw new Error('LIVEKIT_NOT_CONFIGURED');
  const now = Math.floor(Date.now() / 1000);
  return jwt.sign(
    {
      iss: apiKey,
      nbf: now - 5,
      exp: now + ttlSeconds,
      sip: { admin: true, call: true },
    },
    apiSecret,
    { algorithm: 'HS256' }
  );
}

export function createLiveKitRoomToken(params: {
  roomName: string;
  identity: string;
  name?: string;
  metadata?: Record<string, unknown>;
  ttlSeconds?: number;
}): LiveKitTokenResult {
  const { url, apiKey, apiSecret } = config.livekit;
  if (!url || !apiKey || !apiSecret) throw new Error('LIVEKIT_NOT_CONFIGURED');

  const ttl = Math.min(Math.max(params.ttlSeconds ?? 600, 60), 3600);
  const now = Math.floor(Date.now() / 1000);
  const payload: Record<string, unknown> = {
    iss: apiKey,
    sub: params.identity,
    nbf: now - 5,
    exp: now + ttl,
    jti: crypto.randomUUID(),
    name: params.name || params.identity,
    video: {
      roomJoin: true,
      room: params.roomName,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
    },
  };
  if (params.metadata) payload.metadata = JSON.stringify(params.metadata);

  const token = jwt.sign(payload, apiSecret, { algorithm: 'HS256' });
  return {
    url,
    room_name: params.roomName,
    identity: params.identity,
    token,
    expires_in: ttl,
  };
}

export async function listLiveKitSipTrunks(): Promise<{
  reachable: boolean;
  inbound: SipTrunkSummary[];
  outbound: SipTrunkSummary[];
  error?: string;
}> {
  const status = livekitStatus();
  if (!status.configured) return { reachable: false, inbound: [], outbound: [], error: 'LiveKit is not configured.' };
  if (process.env.NODE_ENV === 'test') return { reachable: true, inbound: [], outbound: [] };

  const headers = {
    Authorization: `Bearer ${signAdminSipToken(60)}`,
    'Content-Type': 'application/json',
  };

  try {
    const [inRes, outRes] = await Promise.all([
      axios.post(`${status.http_url}/twirp/livekit.SIP/ListSIPInboundTrunk`, {}, { headers, timeout: 6000 }),
      axios.post(`${status.http_url}/twirp/livekit.SIP/ListSIPOutboundTrunk`, {}, { headers, timeout: 6000 }),
    ]);
    const mapTrunk = (t: any): SipTrunkSummary => ({
      sip_trunk_id: String(t.sip_trunk_id || t.sipTrunkId || ''),
      name: String(t.name || 'SIP Trunk'),
      numbers: Array.isArray(t.numbers) ? t.numbers : [],
      address: t.address ? String(t.address) : undefined,
    });
    return {
      reachable: true,
      inbound: Array.isArray(inRes.data?.items) ? inRes.data.items.map(mapTrunk) : [],
      outbound: Array.isArray(outRes.data?.items) ? outRes.data.items.map(mapTrunk) : [],
    };
  } catch (err: any) {
    const msg = err?.response?.data?.msg || err?.message || 'Could not reach LiveKit SIP API.';
    return { reachable: false, inbound: [], outbound: [], error: String(msg) };
  }
}

export async function dialLiveKitSipCall(params: {
  sipTrunkId: string;
  phoneNumber: string;
  roomName: string;
  agentId: string;
  agentName: string;
}): Promise<{ participant_id: string; sip_call_id: string; room_name: string }> {
  const status = livekitStatus();
  if (!status.configured) throw new Error('LIVEKIT_NOT_CONFIGURED');

  const headers = {
    Authorization: `Bearer ${signAdminSipToken(120)}`,
    'Content-Type': 'application/json',
  };

  const res = await axios.post(
    `${status.http_url}/twirp/livekit.SIP/CreateSIPParticipant`,
    {
      sip_trunk_id: params.sipTrunkId,
      sip_call_to: params.phoneNumber,
      room_name: params.roomName,
      participant_identity: `sip_${crypto.randomUUID().slice(0, 8)}`,
      participant_name: `Caller (${params.phoneNumber})`,
      participant_metadata: JSON.stringify({ agent_id: params.agentId, agent_name: params.agentName, channel: 'livekit_sip' }),
      play_dialtone: true,
    },
    { headers, timeout: 15000 }
  );

  return {
    participant_id: String(res.data?.participant_id || res.data?.participantId || ''),
    sip_call_id: String(res.data?.sip_call_id || res.data?.sipCallId || ''),
    room_name: params.roomName,
  };
}

export async function attachLiveKitSipNumber(
  params: {
    phoneNumber: string;
    provider: string;
    workspaceId: string;
    agentId: string;
    agentName: string;
    sipAddress?: string;
    authUsername?: string;
    authPassword?: string;
  },
  post: (url: string, body: unknown, headers: Record<string, string>) => Promise<{ data: any }> = (url, body, headers) =>
    axios.post(url, body, { headers, timeout: 12000 })
): Promise<{
  phone_number: string;
  provider: string;
  agent_id: string;
  agent_name: string;
  inbound_trunk_id: string;
  dispatch_rule_id: string;
  outbound_trunk_id: string | null;
  sip_uri: string;
}> {
  const status = livekitStatus();
  if (!status.configured) throw new Error('LIVEKIT_NOT_CONFIGURED');

  const headers = {
    Authorization: `Bearer ${signAdminSipToken(120)}`,
    'Content-Type': 'application/json',
  };

  const label = `${params.provider} ${params.phoneNumber} (${params.agentName})`;
  const metadata = JSON.stringify({
    workspace_id: params.workspaceId,
    agent_id: params.agentId,
    agent_name: params.agentName,
    phone_number: params.phoneNumber,
    provider: params.provider,
  });

  // 1. Create Inbound SIP Trunk for this +91 number
  const inRes = await post(
    `${status.http_url}/twirp/livekit.SIP/CreateSIPInboundTrunk`,
    {
      trunk: {
        name: `Inbound: ${label}`,
        numbers: [params.phoneNumber],
        metadata,
      },
    },
    headers
  );
  const inboundTrunkId = String(inRes.data?.sip_trunk_id || inRes.data?.sipTrunkId || '');

  // 2. Create Dispatch Rule routing incoming calls on this trunk to the chosen Agent
  const ruleRes = await post(
    `${status.http_url}/twirp/livekit.SIP/CreateSIPDispatchRule`,
    {
      rule: {
        dispatch_rule_individual: {
          room_prefix: `call_${params.agentId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48)}_`,
        },
      },
      trunk_ids: inboundTrunkId ? [inboundTrunkId] : [],
      name: `Route ${params.phoneNumber} -> ${params.agentName}`,
      metadata,
    },
    headers
  );
  const dispatchRuleId = String(ruleRes.data?.sip_dispatch_rule_id || ruleRes.data?.sipDispatchRuleId || '');

  // 3. Optionally create Outbound SIP Trunk if carrier SIP host was provided
  let outboundTrunkId: string | null = null;
  if (params.sipAddress?.trim()) {
    const outRes = await post(
      `${status.http_url}/twirp/livekit.SIP/CreateSIPOutboundTrunk`,
      {
        trunk: {
          name: `Outbound: ${label}`,
          address: params.sipAddress.trim(),
          numbers: [params.phoneNumber],
          ...(params.authUsername?.trim() ? { auth_username: params.authUsername.trim() } : {}),
          ...(params.authPassword?.trim() ? { auth_password: params.authPassword.trim() } : {}),
          metadata,
        },
      },
      headers
    );
    outboundTrunkId = String(outRes.data?.sip_trunk_id || outRes.data?.sipTrunkId || '') || null;
  }

  return {
    phone_number: params.phoneNumber,
    provider: params.provider,
    agent_id: params.agentId,
    agent_name: params.agentName,
    inbound_trunk_id: inboundTrunkId,
    dispatch_rule_id: dispatchRuleId,
    outbound_trunk_id: outboundTrunkId,
    sip_uri: status.sip_uri_hint,
  };
}

export async function deleteLiveKitSipTrunk(sipTrunkId: string): Promise<void> {
  const status = livekitStatus();
  if (!status.configured) throw new Error('LIVEKIT_NOT_CONFIGURED');
  const headers = {
    Authorization: `Bearer ${signAdminSipToken(60)}`,
    'Content-Type': 'application/json',
  };
  await axios.post(`${status.http_url}/twirp/livekit.SIP/DeleteSIPTrunk`, { sip_trunk_id: sipTrunkId }, { headers, timeout: 10000 });
}
