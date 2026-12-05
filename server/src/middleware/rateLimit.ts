import { Request, Response, NextFunction } from 'express';
import { workspaceId } from './workspace';

export interface WorkspaceRateLimitOptions {
  name: string;
  maxRequests: number;
  windowMs: number;
  enforceInTest?: boolean;
}

/**
 * Sliding-window per-workspace rate limiter for paid AI/Voice endpoints.
 * Bounds memory to 2,000 keys and emits standard X-RateLimit-* + Retry-After headers.
 */
export function workspaceRateLimit(options: WorkspaceRateLimitOptions) {
  const buckets = new Map<string, number[]>();

  return (req: Request, res: Response, next: NextFunction) => {
    if (process.env.NODE_ENV === 'test' && !options.enforceInTest && process.env.ENABLE_RATE_LIMIT_IN_TESTS !== 'true') {
      return next();
    }

    const now = Date.now();
    const cutoff = now - options.windowMs;
    const identity = workspaceId(req) || req.ip || 'anonymous';
    const key = `${options.name}:${identity}`;

    if (buckets.size > 2000) {
      for (const [k, timestamps] of buckets) {
        if (timestamps.length === 0 || timestamps[timestamps.length - 1] <= cutoff) {
          buckets.delete(k);
        }
      }
    }

    const recent = (buckets.get(key) || []).filter(ts => ts > cutoff);
    if (recent.length >= options.maxRequests) {
      const oldest = recent[0];
      const retryAfterSec = Math.max(1, Math.ceil((oldest + options.windowMs - now) / 1000));
      res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
      res.setHeader('X-RateLimit-Remaining', '0');
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        success: false,
        error: {
          code: 'RATE_LIMITED',
          message: `Rate limit exceeded for ${options.name}. Please retry in ${retryAfterSec}s.`,
        },
      });
    }

    recent.push(now);
    buckets.set(key, recent);
    res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, options.maxRequests - recent.length)));
    next();
  };
}
