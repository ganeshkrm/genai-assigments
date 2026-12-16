import { Request, Response, NextFunction } from 'express';
import { randomUUID } from 'crypto';

/**
 * Request ID middleware (Phase 01 build item).
 *
 * Every response carries a requestId (architecture §6.3 envelope + §8 Postman
 * check "Verify response contains requestId"). Honours an inbound
 * X-Correlation-Id (architecture §8 common headers) when present, otherwise
 * generates one. The id is echoed back in the X-Request-Id header.
 */
export function requestIdMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const incoming =
    (req.header('X-Correlation-Id') || req.header('X-Request-Id') || '').trim();

  const requestId = incoming !== '' ? incoming : `req_${randomUUID()}`;
  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  next();
}
