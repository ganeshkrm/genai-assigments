import { Request, Response, NextFunction } from 'express';
import { logger } from '../utils/logger';

/**
 * Central error handler + 404 handler (Phase 01 build items).
 *
 * Architecture requirements:
 *  - §15.2 "Do Not Leak Internal Details" — production errors must NOT expose
 *    stack traces, file paths, regex source, etc.
 *  - Phase 01 Postman check: "Unknown route → 404 with no stack trace".
 *  - Safe error shape: { requestId, error }.
 */

export class AppError extends Error {
  statusCode: number;
  code: string;
  details?: unknown;

  constructor(statusCode: number, code: string, message?: string, details?: unknown) {
    super(message || code);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

/** 404 handler for unknown routes. Must be registered after all routes. */
export function notFoundHandler(req: Request, res: Response): void {
  res.status(404).json({
    requestId: req.requestId,
    error: 'NOT_FOUND',
  });
}

/** Central error handler. Must be registered last. */
export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _next: NextFunction
): void {
  // body-parser errors (malformed JSON, oversized body) arrive here.
  const anyErr = err as { type?: string; status?: number } | undefined;
  if (anyErr?.type === 'entity.parse.failed') {
    res.status(400).json({ requestId: req.requestId, error: 'INVALID_REQUEST' });
    return;
  }
  if (anyErr?.type === 'entity.too.large') {
    // Payload limits are configured in Phase 06; map to the standard 413.
    res.status(413).json({ requestId: req.requestId, error: 'BLOCK' });
    return;
  }

  const isAppError = err instanceof AppError;
  const statusCode = isAppError ? (err as AppError).statusCode : 500;
  const code = isAppError ? (err as AppError).code : 'GUARDRAIL_PROCESSING_FAILED';

  // Log full detail server-side (safe: logger redacts sensitive paths).
  logger.error(
    {
      requestId: req.requestId,
      statusCode,
      code,
      err: err instanceof Error ? { message: err.message, stack: err.stack } : err,
    },
    'Request error'
  );

  // Client response never leaks internals (§15.2).
  const body: Record<string, unknown> = {
    requestId: req.requestId,
    error: code,
  };

  // Only safe, structured validation detail is surfaced (used by later phases).
  if (isAppError && (err as AppError).details !== undefined) {
    body.details = (err as AppError).details;
  }

  res.status(statusCode).json(body);
}
