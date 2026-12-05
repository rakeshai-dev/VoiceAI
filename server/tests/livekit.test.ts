import jwt from 'jsonwebtoken';
import config from '../src/config';
import { createLiveKitRoomToken, livekitStatus } from '../src/services/livekit';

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
});
