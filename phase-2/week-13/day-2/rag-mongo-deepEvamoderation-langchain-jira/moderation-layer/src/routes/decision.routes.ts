import { Router, Request, Response } from 'express';
import { authMiddleware } from '../middleware/auth.middleware';
import { requireRoles, ROLES } from '../middleware/rbac.middleware';
import { combineDecision, InvalidFindingError, DecisionFinding } from '../decision/decision-engine';
import { recordAudit, summarizeFindings } from '../audit/audit.service';

/**
 * Combined decision route (architecture §Phase 17).
 *
 * Phase 17: POST /api/v1/decision — collapse detector/validator findings into
 * one deterministic outcome using the fixed action precedence.
 */
export const decisionRouter = Router();

decisionRouter.post(
  '/decision',
  authMiddleware,
  requireRoles(ROLES.USER),
  (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { findings?: unknown };
    if (!Array.isArray(body.findings)) {
      res.status(400).json({ requestId: req.requestId, error: 'INVALID_REQUEST', fields: ['findings'] });
      return;
    }

    try {
      const result = combineDecision(body.findings as DecisionFinding[]);
      recordAudit(res, { decision: result.decision, findings: summarizeFindings(body.findings as unknown[]) });
      res.status(200).json({ requestId: req.requestId, ...result });
    } catch (err) {
      if (err instanceof InvalidFindingError) {
        res.status(400).json({
          requestId: req.requestId,
          error: 'INVALID_REQUEST',
          fields: [`findings[${err.index}].recommendedAction`],
        });
        return;
      }
      throw err;
    }
  }
);
