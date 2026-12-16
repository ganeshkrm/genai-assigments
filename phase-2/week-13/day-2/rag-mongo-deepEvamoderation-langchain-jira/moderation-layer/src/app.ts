import express, { Application } from 'express';
import helmet from 'helmet';
import pinoHttp from 'pino-http';

import './types/request-context';
import { logger } from './utils/logger';
import { requestIdMiddleware } from './middleware/request-id.middleware';
import { errorHandler, notFoundHandler } from './middleware/error.middleware';
import { buildRateLimiter } from './middleware/rate-limit.middleware';
import { requestTimeout } from './utils/timeout';
import { loadTokenPolicy } from './validators/token.validator';
import { healthRouter } from './routes/health.routes';
import { moderationRouter } from './routes/moderation.routes';
import { adminRouter } from './routes/admin.routes';
import { detectionRouter } from './routes/detection.routes';
import { ragRouter } from './routes/rag.routes';
import { toolsRouter } from './routes/tools.routes';
import { decisionRouter } from './routes/decision.routes';
import { outputModerationRouter } from './routes/output-moderation.routes';
import { outputValidationRouter } from './routes/output-validation.routes';
import { reviewsRouter } from './routes/reviews.routes';
import { auditMiddleware } from './middleware/audit.middleware';

/**
 * Express application assembly (Phase 01).
 *
 * Order matters:
 *   helmet (security headers, §3.1)
 *   -> request-id (so every log line + error carries a correlation id)
 *   -> http logger (redacting, §14)
 *   -> body parsing
 *   -> routes
 *   -> 404
 *   -> central error handler (last)
 */
export function createApp(): Application {
  const app = express();

  // Common HTTP security headers.
  app.use(helmet());

  // Correlation id on every request/response.
  app.use(requestIdMiddleware);

  // Structured, redacting HTTP request logging.
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => (req as express.Request).requestId,
      customProps: (req) => ({ requestId: (req as express.Request).requestId }),
    })
  );

  const tokenPolicy = loadTokenPolicy();

  // JSON body parsing with a configured byte limit (Phase 06). Oversized body
  // -> entity.too.large -> 413 (handled in error middleware).
  app.use(express.json({ limit: tokenPolicy.maxRequestBytes }));

  // Health/readiness are not rate-limited or budget-capped.
  app.use('/', healthRouter);

  // API surface: per-client/app rate limit (429) + per-request timeout budget.
  app.use('/api/v1', buildRateLimiter());
  app.use('/api/v1', requestTimeout(tokenPolicy.timeoutBudgetMs));

  // Safe audit event per API request (correlation + decision + timing + status).
  app.use('/api/v1', auditMiddleware);

  app.use('/api/v1', moderationRouter);
  app.use('/api/v1', adminRouter);
  app.use('/api/v1', detectionRouter);
  app.use('/api/v1', ragRouter);
  app.use('/api/v1', toolsRouter);
  app.use('/api/v1', decisionRouter);
  app.use('/api/v1', outputModerationRouter);
  app.use('/api/v1', outputValidationRouter);
  app.use('/api/v1', reviewsRouter);

  // Unknown route -> safe 404 (no stack trace).
  app.use(notFoundHandler);

  // Central error handler (must be last).
  app.use(errorHandler);

  return app;
}
