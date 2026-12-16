import { Request, Response, NextFunction } from 'express';
import { logger } from './logger';

/**
 * Timeout budget utilities (Phase 06).
 *
 * Architecture: every request/adapter has a timeout budget; on timeout the
 * gateway fails safely (§15.1). withTimeout wraps any async operation; the
 * request-timeout middleware caps total request processing time and responds
 * 503 (fail-safe, do not forward) if the budget is exceeded.
 */

export class TimeoutError extends Error {
  constructor(message = 'TIMEOUT') {
    super(message);
    this.name = 'TimeoutError';
  }
}

export function withTimeout<T>(
  operation: Promise<T>,
  ms: number,
  label = 'operation'
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new TimeoutError(`${label} exceeded ${ms}ms budget`));
    }, ms);
    operation.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

/** Express middleware enforcing a per-request processing budget. */
export function requestTimeout(budgetMs: number) {
  return function (req: Request, res: Response, next: NextFunction): void {
    const timer = setTimeout(() => {
      if (!res.headersSent) {
        logger.error(
          { requestId: req.requestId, budgetMs },
          'Request exceeded timeout budget; failing safe'
        );
        res.status(503).json({
          requestId: req.requestId,
          error: 'GUARDRAIL_PROCESSING_FAILED',
        });
      }
    }, budgetMs);
    res.on('finish', () => clearTimeout(timer));
    res.on('close', () => clearTimeout(timer));
    next();
  };
}
