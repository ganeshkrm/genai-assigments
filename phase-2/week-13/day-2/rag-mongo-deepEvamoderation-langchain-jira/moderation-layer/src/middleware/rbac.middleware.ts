import { Request, Response, NextFunction } from 'express';
import { logger } from '../utils/logger';

/**
 * Role-Based Access Control middleware (Phase 03).
 *
 * Architecture requirements:
 *  - Authentication proves identity; authorization decides what it can do.
 *  - Roles come from TRUSTED IDENTITY CLAIMS (req.auth.roles, populated by the
 *    auth middleware from the verified JWT), never from user-controlled request
 *    fields (body/header/query). This middleware simply never reads those, so
 *    role tampering via body/header is inherently ignored.
 *  - Wrong role => 403 { requestId, error: "FORBIDDEN" }.
 *  - Fail closed: if there is no authenticated context, deny.
 *
 * Roles (architecture §Phase 03):
 *   moderation.user     -> production moderation endpoints
 *   moderation.tester   -> diagnostic detector endpoints
 *   moderation.reviewer -> review escalations
 *   moderation.admin    -> protected policy administration endpoints
 */
export const ROLES = {
  USER: 'moderation.user',
  TESTER: 'moderation.tester',
  REVIEWER: 'moderation.reviewer',
  ADMIN: 'moderation.admin',
} as const;

export type RoleName = (typeof ROLES)[keyof typeof ROLES];

/**
 * Require at least one of the given roles. The caller must already be
 * authenticated (authMiddleware runs first).
 */
export function requireRoles(...allowed: string[]) {
  return function rbac(req: Request, res: Response, next: NextFunction): void {
    // Defensive: RBAC must always sit behind authentication.
    if (!req.auth) {
      logger.error(
        { requestId: req.requestId },
        'RBAC invoked without authenticated context; failing closed'
      );
      res.status(401).json({ requestId: req.requestId, error: 'UNAUTHENTICATED' });
      return;
    }

    const userRoles = req.auth.roles || [];
    const permitted = userRoles.some((r) => allowed.includes(r));

    if (!permitted) {
      // Log role NAMES only (safe metadata) — never raw tokens/claims.
      logger.warn(
        {
          requestId: req.requestId,
          subject: req.auth.subject,
          requiredRoles: allowed,
          actualRoles: userRoles,
        },
        'Authorization denied'
      );
      res.status(403).json({ requestId: req.requestId, error: 'FORBIDDEN' });
      return;
    }

    next();
  };
}
