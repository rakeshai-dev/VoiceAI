import express from 'express';
import request from 'supertest';
import { workspaceRateLimit } from '../src/middleware/rateLimit';

describe('Per-workspace rate limiting middleware', () => {
  test('enforces per-workspace quota, isolates workspaces, and returns 429 with Retry-After', async () => {
    const app = express();
    app.use((req: any, _res, next) => {
      req.user = { workspaceId: req.headers['x-test-workspace'] || 'ws_a' };
      next();
    });
    app.post('/paid', workspaceRateLimit({ name: 'paid_test', maxRequests: 2, windowMs: 60_000, enforceInTest: true }), (_req, res) => {
      res.json({ ok: true });
    });

    const r1 = await request(app).post('/paid').set('x-test-workspace', 'ws_a');
    expect(r1.status).toBe(200);
    expect(r1.headers['x-ratelimit-remaining']).toBe('1');

    const r2 = await request(app).post('/paid').set('x-test-workspace', 'ws_a');
    expect(r2.status).toBe(200);
    expect(r2.headers['x-ratelimit-remaining']).toBe('0');

    // 3rd request for ws_a is blocked
    const r3 = await request(app).post('/paid').set('x-test-workspace', 'ws_a');
    expect(r3.status).toBe(429);
    expect(r3.body.error?.code).toBe('RATE_LIMITED');
    expect(Number(r3.headers['retry-after'])).toBeGreaterThanOrEqual(1);

    // Different workspace ws_b is unaffected
    const r4 = await request(app).post('/paid').set('x-test-workspace', 'ws_b');
    expect(r4.status).toBe(200);
    expect(r4.headers['x-ratelimit-remaining']).toBe('1');
  });
});
