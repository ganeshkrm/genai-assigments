/**
 * Shared request-context types.
 *  - Phase 01: requestId
 *  - Phase 02: auth (authenticated subject derived from trusted token claims)
 */
import 'express';

export interface AuthContext {
  /** Subject identifier from the token `sub` claim. */
  subject: string;
  /** Roles from trusted identity claims (enforced in Phase 03). */
  roles: string[];
  /** Application id claim, if present. */
  applicationId?: string;
  /** Raw verified claims (never logged in full). */
  claims: Record<string, unknown>;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      requestId: string;
      auth?: AuthContext;
    }
  }
}

export {};
