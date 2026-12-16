import { Router, Request, Response } from 'express';
import { authMiddleware } from '../middleware/auth.middleware';
import { requireRoles, ROLES } from '../middleware/rbac.middleware';
import { validateToolAction, ToolActionInput } from '../tools/tool-authorization.service';

/**
 * Agent / tool-action routes (architecture §Phase 16).
 *
 * The caller is the agent runtime (authenticated with moderation.user). The
 * END-user's authorization context (roles, tenantId) travels in the body, as in
 * the RAG routes — the decision is about the acting user, not the service token.
 *
 * Phase 16: POST /api/v1/tools/validate-action
 */
export const toolsRouter = Router();

toolsRouter.post(
  '/tools/validate-action',
  authMiddleware,
  requireRoles(ROLES.USER),
  (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { tool?: unknown; action?: unknown };

    const missing: string[] = [];
    if (typeof body.tool !== 'string') missing.push('tool');
    if (typeof body.action !== 'string') missing.push('action');
    if (missing.length > 0) {
      res.status(400).json({ requestId: req.requestId, error: 'INVALID_REQUEST', fields: missing });
      return;
    }

    const result = validateToolAction(body as ToolActionInput);
    res.status(200).json({ requestId: req.requestId, ...result });
  }
);
