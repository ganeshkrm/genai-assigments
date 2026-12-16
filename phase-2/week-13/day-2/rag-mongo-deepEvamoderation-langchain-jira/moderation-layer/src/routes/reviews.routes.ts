import { Router, Request, Response } from 'express';
import { authMiddleware } from '../middleware/auth.middleware';
import { requireRoles, ROLES } from '../middleware/rbac.middleware';
import { loadConfig } from '../utils/config-loader';
import { recordAudit, summarizeFindings } from '../audit/audit.service';
import { createReview, getReview, listReviews, ReviewStatus } from '../reviews/review.store';
import { DecisionAction } from '../types/findings';

/**
 * Human-escalation + reviewer routes (Phase 20, architecture §Phase 20).
 *
 *  - POST /api/v1/reviews        (moderation.user)     create an escalation review
 *  - GET  /api/v1/reviews        (moderation.reviewer) list reviews
 *  - GET  /api/v1/reviews/:id    (moderation.reviewer) fetch one review
 *
 * The reviewer endpoints require the reviewer role (§ "Reviewer endpoint
 * requires reviewer role"). Reviews hold safe metadata only; the originating
 * requestId is preserved for correlation.
 */
export const reviewsRouter = Router();

const VALID_ACTIONS: DecisionAction[] = ['ALLOW', 'WARN', 'MASK', 'SAFE_RESPONSE', 'ESCALATE', 'BLOCK'];

reviewsRouter.post(
  '/reviews',
  authMiddleware,
  requireRoles(ROLES.USER),
  (req: Request, res: Response) => {
    const body = (req.body ?? {}) as {
      originalRequestId?: unknown;
      decision?: unknown;
      findings?: unknown;
    };

    // Default to ESCALATE (escalated case); accept any valid action if supplied.
    const decision =
      typeof body.decision === 'string' && VALID_ACTIONS.includes(body.decision as DecisionAction)
        ? body.decision
        : 'ESCALATE';

    const findings = summarizeFindings(Array.isArray(body.findings) ? (body.findings as unknown[]) : []);

    const review = createReview({
      decision,
      requestId: typeof body.originalRequestId === 'string' ? body.originalRequestId : req.requestId,
      subjectId: req.auth?.subject ?? null,
      applicationId: req.auth?.applicationId ?? null,
      policyVersion: loadConfig().policyVersion,
      findings,
    });

    // Make the audit event for this request carry the review id + decision.
    recordAudit(res, { decision, findings, reviewId: review.reviewId });

    res.status(201).json({
      requestId: req.requestId,
      reviewId: review.reviewId,
      status: review.status,
      decision: review.decision,
    });
  }
);

reviewsRouter.get(
  '/reviews',
  authMiddleware,
  requireRoles(ROLES.REVIEWER),
  (req: Request, res: Response) => {
    const raw = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : undefined;
    const status = raw === 'PENDING' || raw === 'RESOLVED' ? (raw as ReviewStatus) : undefined;
    res.status(200).json({ requestId: req.requestId, reviews: listReviews(status) });
  }
);

reviewsRouter.get(
  '/reviews/:id',
  authMiddleware,
  requireRoles(ROLES.REVIEWER),
  (req: Request, res: Response) => {
    const review = getReview(req.params.id);
    if (!review) {
      res.status(404).json({ requestId: req.requestId, error: 'NOT_FOUND' });
      return;
    }
    res.status(200).json({ requestId: req.requestId, review });
  }
);
