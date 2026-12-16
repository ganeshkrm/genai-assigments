import { rateLimit } from 'express-rate-limit';
import { Request, Response } from 'express';
import { loadTokenPolicy } from '../validators/token.validator';
import { logger } from '../utils/logger';

/**
 * Per-client / application rate limiting (Phase 06).
 *
 * Architecture: prevent unbounded resource usage. Rate exceeded -> 429 (§6.4).
 * Keyed by application id (X-Application-Id) when present, else client IP.
 * Limits come from versioned config (token-policy.yaml -> rateLimit).
 */
export function buildRateLimiter() {
  const policy = loadTokenPolicy();
  return rateLimit({
    windowMs: policy.rateLimit.windowMs,
    limit: policy.rateLimit.maxRequests,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req: Request): string => {
      const appId = (req.header('X-Application-Id') || '').trim();
      if (appId !== '') return `app:${appId}`;
      return `ip:${req.ip || 'unknown'}`;
    },
    handler: (req: Request, res: Response) => {
      logger.warn({ requestId: req.requestId }, 'Rate limit exceeded');
      res.status(429).json({
        requestId: req.requestId,
        error: 'RATE_LIMITED',
      });
    },
  });
}
