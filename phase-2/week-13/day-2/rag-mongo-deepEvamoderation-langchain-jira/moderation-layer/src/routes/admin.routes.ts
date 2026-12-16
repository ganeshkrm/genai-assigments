import { Router, Request, Response } from 'express';
import { authMiddleware } from '../middleware/auth.middleware';
import { requireRoles, ROLES } from '../middleware/rbac.middleware';
import { loadConfig } from '../utils/config-loader';

/**
 * Protected policy-administration routes (architecture §Phase 03, §5.2).
 *
 * GET /api/v1/admin/policy — returns the active moderation policy. Requires an
 * authenticated caller holding the moderation.admin role. Non-admins get 403
 * FORBIDDEN. The policy file contains thresholds/actions only (no secrets or
 * regex sources), so it is safe to return to an authorized admin.
 */
export const adminRouter = Router();

adminRouter.get(
  '/admin/policy',
  authMiddleware,
  requireRoles(ROLES.ADMIN),
  (req: Request, res: Response) => {
    const cfg = loadConfig();
    res.status(200).json({
      requestId: req.requestId,
      policyVersion: cfg.policyVersion,
      policy: cfg.policy,
    });
  }
);
