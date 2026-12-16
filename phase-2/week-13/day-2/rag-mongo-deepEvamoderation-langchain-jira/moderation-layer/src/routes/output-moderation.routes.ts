import { Router, Request, Response } from 'express';
import { authMiddleware } from '../middleware/auth.middleware';
import { requireRoles, ROLES } from '../middleware/rbac.middleware';
import { moderateOutput } from '../moderation/output-moderation.service';

/**
 * Output moderation route (architecture §Phase 18).
 *
 * POST /api/v1/moderate/output — independently re-validate generated content
 * before it is delivered to the caller. Raw content is never echoed back; only a
 * masked copy of deliverable output (when masking was applied) is returned.
 */
export const outputModerationRouter = Router();

outputModerationRouter.post(
  '/moderate/output',
  authMiddleware,
  requireRoles(ROLES.USER),
  (req: Request, res: Response) => {
    const body = (req.body ?? {}) as {
      originalRequestId?: unknown;
      content?: unknown;
      tenantId?: unknown;
    };

    if (typeof body.content !== 'string' || body.content.length === 0) {
      res.status(400).json({ requestId: req.requestId, error: 'INVALID_REQUEST', fields: ['content'] });
      return;
    }

    const result = moderateOutput({
      content: body.content,
      roles: req.auth?.roles ?? [],
      tenantId: typeof body.tenantId === 'string' ? body.tenantId : null,
    });

    res.status(200).json({
      requestId: req.requestId,
      originalRequestId: typeof body.originalRequestId === 'string' ? body.originalRequestId : null,
      ...result,
    });
  }
);
