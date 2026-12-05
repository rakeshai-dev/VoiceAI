import { EventEmitter } from 'events';
import WebSocket from 'ws';
import { CartesiaWsPool } from '../src/services/cartesia_ws';

class FakeSocket extends EventEmitter {
  public readyState: number = WebSocket.OPEN;
  public sent: any[] = [];
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.readyState = WebSocket.CLOSED;
    this.emit('close');
  }
  terminate() {
    this.close();
  }
}

describe('CartesiaWsPool', () => {
  test('reuses one warm WebSocket across multiple segments and streams PCM chunks', async () => {
    const sockets: FakeSocket[] = [];
    const pool = new CartesiaWsPool(() => {
      const sock = new FakeSocket();
      sockets.push(sock);
      setImmediate(() => sock.emit('open'));
      return sock as unknown as WebSocket;
    });

    const received: Buffer[] = [];
    const controller = new AbortController();

    const first = pool.streamPcm({
      apiKey: 'test-key',
      modelId: 'sonic-3.6',
      voiceId: 'voice-1',
      language: 'en',
      transcript: 'First sentence.',
      contextId: 'ctx-1',
      signal: controller.signal,
      onChunk: buf => received.push(buf),
    });

    await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setImmediate(resolve));
    expect(sockets).toHaveLength(1);
    expect(sockets[0].sent[0].context_id).toBe('ctx-1');
    expect(sockets[0].sent[0].output_format).toEqual({ container: 'raw', encoding: 'pcm_s16le', sample_rate: 24000 });

    const sample = Buffer.from([1, 2, 3, 4]);
    sockets[0].emit('message', Buffer.from(JSON.stringify({ type: 'chunk', context_id: 'ctx-1', data: sample.toString('base64') })));
    sockets[0].emit('message', Buffer.from(JSON.stringify({ type: 'done', context_id: 'ctx-1' })));
    await first;

    expect(Buffer.concat(received)).toEqual(sample);

    // Second sentence should reuse the exact same WebSocket connection
    const second = pool.streamPcm({
      apiKey: 'test-key',
      modelId: 'sonic-3.6',
      voiceId: 'voice-1',
      language: 'en',
      transcript: 'Second sentence.',
      contextId: 'ctx-2',
      signal: controller.signal,
      onChunk: buf => received.push(buf),
    });

    await new Promise(resolve => setImmediate(resolve));
    expect(sockets).toHaveLength(1);
    sockets[0].emit('message', Buffer.from(JSON.stringify({ type: 'done', context_id: 'ctx-2' })));
    await second;
    pool.close();
  });

  test('sends cancel frame immediately when caller barges in (AbortSignal)', async () => {
    const sock = new FakeSocket();
    const pool = new CartesiaWsPool(() => {
      setImmediate(() => sock.emit('open'));
      return sock as unknown as WebSocket;
    });

    const controller = new AbortController();
    const stream = pool.streamPcm({
      apiKey: 'test-key',
      modelId: 'sonic-3.6',
      voiceId: 'voice-1',
      language: 'en',
      transcript: 'Long answer that gets interrupted.',
      contextId: 'ctx-barge',
      signal: controller.signal,
      onChunk: () => {},
    });

    await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setImmediate(resolve));
    controller.abort();

    await expect(stream).rejects.toThrow('Speech stream stopped');
    expect(sock.sent[sock.sent.length - 1]).toEqual({ context_id: 'ctx-barge', cancel: true });
    pool.close();
  });
});
