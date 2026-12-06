import jwt from 'jsonwebtoken';
import express from 'express';
import request from 'supertest';
import config from '../src/config';
import { attachLiveKitSipNumber, createLiveKitRoomToken, livekitStatus } from '../src/services/livekit';
import livekitRouter from '../src/routes/livekit';
import { platformAccess } from '../src/middleware/platformAccess';

describe('LiveKit WebRTC & SIP service', () => {
  const prev = { ...config.livekit };

  afterEach(() => {
    config.livekit.url = prev.url;
    config.livekit.apiKey = prev.apiKey;
    config.livekit.apiSecret = prev.apiSecret;
  });

  test('reports configured status and computes SIP host from LiveKit Cloud URL', () => {
    config.livekit.url = 'wss://demo-project.livekit.cloud';
    config.livekit.apiKey = 'API_TEST_KEY';
    config.livekit.apiSecret = 'TEST_SECRET_VALUE_1234567890';

    const status = livekitStatus();
    expect(status.configured).toBe(true);
    expect(status.http_url).toBe('https://demo-project.livekit.cloud');
    expect(status.sip_uri_hint).toBe('sip:demo-project.sip.livekit.cloud');
  });

  test('signs a valid HS256 LiveKit room token with video grants and metadata', () => {
    config.livekit.url = 'wss://demo-project.livekit.cloud';
    config.livekit.apiKey = 'API_TEST_KEY';
    config.livekit.apiSecret = 'TEST_SECRET_VALUE_1234567890';

    const issued = createLiveKitRoomToken({
      roomName: 'voiceai_room_1',
      identity: 'user_abc',
      name: 'Rakesh',
      metadata: { agent_id: 'agent_1' },
      ttlSeconds: 300,
    });

    expect(issued.url).toBe('wss://demo-project.livekit.cloud');
    expect(issued.room_name).toBe('voiceai_room_1');
    const decoded = jwt.verify(issued.token, config.livekit.apiSecret) as any;
    expect(decoded.iss).toBe('API_TEST_KEY');
    expect(decoded.sub).toBe('user_abc');
    expect(decoded.video).toEqual({
      roomJoin: true,
      room: 'voiceai_room_1',
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
    });
    expect(JSON.parse(decoded.metadata)).toEqual({ agent_id: 'agent_1' });
  });

  test('attaches an Indian +91 SIP number by creating inbound trunk, dispatch rule, and optional outbound trunk', async () => {
    config.livekit.url = 'wss://demo-project.livekit.cloud';
    config.livekit.apiKey = 'API_TEST_KEY';
    config.livekit.apiSecret = 'TEST_SECRET_VALUE_1234567890';

    const calls: Array<{ url: string; body: any }> = [];
    const result = await attachLiveKitSipNumber(
      {
        phoneNumber: '+918045678901',
        provider: 'Plivo India',
        workspaceId: 'ws_1',
        agentId: 'agent_maya',
        agentName: 'Maya',
        sipAddress: 'sip.plivo.com',
        authUsername: 'plivo_user',
        authPassword: 'plivo_password',
      },
      async (url, body) => {
        calls.push({ url, body });
        if (url.includes('CreateSIPInboundTrunk')) return { data: { sip_trunk_id: 'ST_IN_123' } };
        if (url.includes('CreateSIPDispatchRule')) return { data: { sip_dispatch_rule_id: 'SDR_456' } };
        if (url.includes('CreateSIPOutboundTrunk')) return { data: { sip_trunk_id: 'ST_OUT_789' } };
        return { data: {} };
      }
    );

    expect(calls).toHaveLength(3);
    expect(result.inbound_trunk_id).toBe('ST_IN_123');
    expect(result.dispatch_rule_id).toBe('SDR_456');
    expect(result.outbound_trunk_id).toBe('ST_OUT_789');
    expect(result.sip_uri).toBe('sip:demo-project.sip.livekit.cloud');
    expect(calls[0].body.trunk.numbers).toEqual(['+918045678901']);
    expect(calls[1].body.trunk_ids).toEqual(['ST_IN_123']);
    expect(calls[2].body.trunk.address).toBe('sip.plivo.com');
  });

  test('LiveKit phone bridge authenticates with LIVEKIT_API_SECRET and starts/ends a phone session', async () => {
    config.livekit.url = 'wss://demo-project.livekit.cloud';
    config.livekit.apiKey = 'API_TEST_KEY';
    config.livekit.apiSecret = 'BRIDGE_TEST_SECRET_987654321';

    const app = express();
    app.use(express.json());
    app.use('/api', platformAccess);
    app.use('/api/livekit', livekitRouter);

    // Rejects missing/wrong secret
    const unauth = await request(app)
      .post('/api/livekit/bridge/session/start')
      .send({ room_name: 'call_agent_support_abc123' });
    expect(unauth.status).toBe(401);

    // Accepts valid secret and resolves agent from LiveKit dispatch room prefix
    const started = await request(app)
      .post('/api/livekit/bridge/session/start')
      .set('Authorization', `Bearer ${config.livekit.apiSecret}`)
      .send({ room_name: 'call_agent_support_abc123', caller_number: '+919876543210' });
    expect(started.status).toBe(201);
    expect(started.body.session_id).toBeTruthy();
    expect(started.body.agent?.name).toBeTruthy();

    // Cleanly closes session on hangup
    const ended = await request(app)
      .post(`/api/livekit/bridge/session/${started.body.session_id}/end`)
      .set('Authorization', `Bearer ${config.livekit.apiSecret}`);
    expect(ended.status).toBe(200);
    expect(ended.body.closed).toBe(true);
  });
});
