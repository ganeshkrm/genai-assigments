import { Router, Request, Response } from 'express';
import { loadConfig } from '../utils/config-loader';

/**
 * Health + readiness endpoints (Phase 01).
 *
 *  GET /health  -> liveness: the process is up and can serve.
 *  GET /ready   -> readiness: required security configuration is loaded and
 *                  validated. If a required config file is broken/missing,
 *                  this MUST NOT report READY (Phase 01 Postman check).
 */
export const healthRouter = Router();

healthRouter.get('/health', (_req: Request, res: Response) => {
  res.status(200).json({
    status: 'UP',
    service: 'genai-guardrail-gateway',
  });
});

healthRouter.get('/ready', (_req: Request, res: Response) => {
  const cfg = loadConfig();

  if (!cfg.ready) {
    // Fail safely: not ready => 503, and no policyVersion claim.
    res.status(503).json({
      status: 'NOT_READY',
      reason: 'CONFIGURATION_INVALID',
      errorCount: cfg.errors.length,
    });
    return;
  }

  res.status(200).json({
    status: 'READY',
    policyVersion: cfg.policyVersion,
  });
});
