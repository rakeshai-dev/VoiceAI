import crypto from 'crypto';
import WebSocket from 'ws';
import logger from '../utils/logger';

export interface CartesiaWsRequest {
  apiKey: string;
  modelId: string;
  voiceId: string;
  language: string;
  transcript: string;
  contextId?: string;
  signal: AbortSignal;
  onChunk: (pcm: Buffer) => void;
}

interface PendingContext {
  onChunk: (pcm: Buffer) => void;
  resolve: () => void;
  reject: (err: Error) => void;
  cleanup: () => void;
}

const CARTESIA_WS_URL = 'wss://api.cartesia.ai/tts/websocket?cartesia_version=2025-04-16';
const IDLE_CLOSE_MS = 120_000;

/**
 * Maintains a warm, persistent WebSocket connection to Cartesia's streaming TTS API.
 * Eliminates per-sentence TLS/HTTP handshake overhead and supports instant context
 * cancellation on caller barge-in.
 */
export class CartesiaWsPool {
  private ws: WebSocket | null = null;
  private connecting: Promise<WebSocket> | null = null;
  private currentKey = '';
  private contexts = new Map<string, PendingContext>();
  private idleTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private wsFactory: (url: string, headers: Record<string, string>) => WebSocket = (url, headers) => new WebSocket(url, { headers, handshakeTimeout: 8000 })) {}

  private resetIdleTimer(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      if (this.contexts.size === 0 && this.ws) {
        try { this.ws.close(); } catch {}
        this.ws = null;
      }
    }, IDLE_CLOSE_MS);
    this.idleTimer.unref?.();
  }

  public warm(apiKey: string): void {
    if (!apiKey) return;
    void this.ensureConnected(apiKey).catch(() => {});
  }

  private async ensureConnected(apiKey: string): Promise<WebSocket> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.currentKey === apiKey) {
      this.resetIdleTimer();
      return this.ws;
    }
    if (this.connecting && this.currentKey === apiKey) return this.connecting;

    if (this.ws) {
      try { this.ws.terminate(); } catch {}
      this.ws = null;
    }
    this.currentKey = apiKey;

    this.connecting = new Promise<WebSocket>((resolve, reject) => {
      const socket = this.wsFactory(CARTESIA_WS_URL, {
        'X-API-Key': apiKey,
        'Cartesia-Version': '2025-04-16',
      });
      let settled = false;

      const failAll = (err: Error) => {
        for (const [, pending] of this.contexts) {
          pending.cleanup();
          pending.reject(err);
        }
        this.contexts.clear();
      };

      socket.on('open', () => {
        settled = true;
        this.ws = socket;
        this.connecting = null;
        this.resetIdleTimer();
        resolve(socket);
      });

      socket.on('message', (raw: WebSocket.RawData) => {
        this.resetIdleTimer();
        try {
          const msg = JSON.parse(raw.toString());
          const ctxId: string | undefined = msg.context_id;
          if (!ctxId) return;
          const pending = this.contexts.get(ctxId);
          if (!pending) return;

          if (msg.type === 'chunk' && typeof msg.data === 'string' && msg.data.length > 0) {
            pending.onChunk(Buffer.from(msg.data, 'base64'));
          } else if (msg.type === 'done' || msg.done === true) {
            this.contexts.delete(ctxId);
            pending.cleanup();
            pending.resolve();
          } else if (msg.type === 'error') {
            this.contexts.delete(ctxId);
            pending.cleanup();
            pending.reject(new Error(msg.error || msg.message || 'Cartesia WS error'));
          }
        } catch {
          // Ignore malformed frame
        }
      });

      socket.on('error', (err: Error) => {
        logger.warn('[CartesiaWS] Connection error', { message: err?.message });
        if (!settled) {
          settled = true;
          this.connecting = null;
          reject(err);
        } else {
          if (this.ws === socket) this.ws = null;
          failAll(err);
        }
      });

      socket.on('close', () => {
        if (this.ws === socket) this.ws = null;
        if (!settled) {
          settled = true;
          this.connecting = null;
          reject(new Error('Cartesia WS closed before open'));
        } else if (this.contexts.size > 0) {
          failAll(new Error('Cartesia WS closed mid-stream'));
        }
      });
    });

    return this.connecting;
  }

  public async streamPcm(req: CartesiaWsRequest): Promise<void> {
    if (req.signal.aborted) throw new Error('Speech stream stopped');
    const socket = await this.ensureConnected(req.apiKey);
    if (req.signal.aborted) throw new Error('Speech stream stopped');

    const contextId = req.contextId || `ctx_${crypto.randomUUID()}`;
    return new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        if (!this.contexts.has(contextId)) return;
        this.contexts.delete(contextId);
        if (socket.readyState === WebSocket.OPEN) {
          try { socket.send(JSON.stringify({ context_id: contextId, cancel: true })); } catch {}
        }
        reject(new Error('Speech stream stopped'));
      };
      req.signal.addEventListener('abort', onAbort, { once: true });

      const cleanup = () => {
        req.signal.removeEventListener('abort', onAbort);
        this.resetIdleTimer();
      };

      this.contexts.set(contextId, {
        onChunk: req.onChunk,
        resolve,
        reject,
        cleanup,
      });

      const payload = {
        model_id: req.modelId,
        transcript: req.transcript,
        voice: { mode: 'id', id: req.voiceId },
        language: req.language || 'en',
        context_id: contextId,
        continue: false,
        output_format: {
          container: 'raw',
          encoding: 'pcm_s16le',
          sample_rate: 24000,
        },
      };

      try {
        socket.send(JSON.stringify(payload));
      } catch (err) {
        this.contexts.delete(contextId);
        cleanup();
        reject(err instanceof Error ? err : new Error('Cartesia WS send failed'));
      }
    });
  }

  public close(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    if (this.ws) {
      try { this.ws.close(); } catch {}
      this.ws = null;
    }
    this.contexts.clear();
  }
}

export const cartesiaWsPool = new CartesiaWsPool();
