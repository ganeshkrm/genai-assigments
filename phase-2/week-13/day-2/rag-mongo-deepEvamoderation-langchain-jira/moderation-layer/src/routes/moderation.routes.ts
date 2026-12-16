import { Router } from 'express';
import { authMiddleware } from '../middleware/auth.middleware';
import { requireRoles, ROLES } from '../middleware/rbac.middleware';
import { validateModerationRequest } from '../validators/request.validator';
import { enforceInputTokenLimit } from '../validators/token.validator';
import { moderate } from '../controllers/moderation.controller';

/**
 * Production-facing moderation routes (architecture §5.1).
 *
 * Phase 02: POST /api/v1/moderate is protected by authentication.
 * Phase 03: it additionally requires the moderation.user role.
 * Phase 05: request/schema validation runs before the handler.
 * Phase 06: input token-limit pre-check after validation.
 * Detectors (Phase 08+) layer on later.
 */
export const moderationRouter = Router();

moderationRouter.post(
  '/moderate',
  authMiddleware,
  requireRoles(ROLES.USER),
  validateModerationRequest,
  enforceInputTokenLimit,
  moderate
);
