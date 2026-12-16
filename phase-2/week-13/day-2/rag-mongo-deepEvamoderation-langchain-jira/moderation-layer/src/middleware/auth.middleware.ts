import { Request, Response, NextFunction } from 'express';
import jwt, {
  JwtPayload,
  TokenExpiredError,
  JsonWebTokenError,
  NotBeforeError,
} from 'jsonwebtoken';
import { AuthContext } from '../types/request-context';
import { logger } from '../utils/logger';

/**
 * Authentication middleware (Phase 02).
 *
 * Architecture requirements:
 *  - Bearer-token middleware.
 *  - Local profile: signed development JWT (HS256) verified by shared secret.
 *  - Production profile: verify issuer, audience, signature, expiry via the
 *    organization's OIDC/OAuth provider (JWKS). The verification contract is the
 *    same; only the key source differs. (JWKS wiring is a production adapter.)
 *  - Never create a hard-coded production password/token: the signing secret is
 *    read from the environment/secret manager, never embedded in code.
 *  - Failure shape: { requestId, error: "UNAUTHENTICATED" } with HTTP 401.
 *  - Fail safely: if auth cannot be performed (no secret configured), we do NOT
 *    let the request through — we fail closed.
 *
 * Done criteria: no protected moderation endpoint works anonymously.
 */

interface AuthConfig {
  profile: string;
  secret: string | undefined;
  issuer: string | undefined;
  audience: string | undefined;
}

function getAuthConfig(): AuthConfig {
  return {
    profile: (process.env.AUTH_PROFILE || 'local').toLowerCase(),
    secret: process.env.JWT_SECRET,
    issuer: process.env.JWT_ISSUER,
    audience: process.env.JWT_AUDIENCE,
  };
}

function unauthenticated(req: Request, res: Response, reason: string): void {
  // Log the REASON (safe) but never the token value.
  logger.warn({ requestId: req.requestId, reason }, 'Authentication failed');
  res.status(401).json({
    requestId: req.requestId,
    error: 'UNAUTHENTICATED',
  });
}

function extractRoles(payload: JwtPayload): string[] {
  const raw = (payload as Record<string, unknown>).roles ?? (payload as Record<string, unknown>).role;
  if (Array.isArray(raw)) return raw.filter((r): r is string => typeof r === 'string');
  if (typeof raw === 'string' && raw.trim() !== '') return raw.split(/[\s,]+/).filter(Boolean);
  return [];
}

export function authMiddleware(req: Request, res: Response, next: NextFunction): void {
  const cfg = getAuthConfig();

  // Fail closed: auth misconfigured => do not allow anonymous passage.
  if (!cfg.secret) {
    logger.error(
      { requestId: req.requestId },
      'Auth misconfigured: no JWT verification key available; failing closed'
    );
    res.status(503).json({
      requestId: req.requestId,
      error: 'GUARDRAIL_PROCESSING_FAILED',
    });
    return;
  }

  const header = req.header('Authorization') || req.header('authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match) {
    unauthenticated(req, res, 'missing_or_malformed_authorization_header');
    return;
  }

  const token = match[1].trim();
  if (token === '') {
    unauthenticated(req, res, 'empty_bearer_token');
    return;
  }

  try {
    const verifyOptions: jwt.VerifyOptions = { algorithms: ['HS256'] };
    if (cfg.issuer) verifyOptions.issuer = cfg.issuer;
    if (cfg.audience) verifyOptions.audience = cfg.audience;

    const decoded = jwt.verify(token, cfg.secret, verifyOptions);

    if (typeof decoded === 'string' || !decoded) {
      unauthenticated(req, res, 'unexpected_token_payload');
      return;
    }

    const payload = decoded as JwtPayload;
    const subject = typeof payload.sub === 'string' ? payload.sub : '';
    if (subject === '') {
      unauthenticated(req, res, 'missing_subject_claim');
      return;
    }

    const auth: AuthContext = {
      subject,
      roles: extractRoles(payload),
      applicationId:
        typeof (payload as Record<string, unknown>).applicationId === 'string'
          ? ((payload as Record<string, unknown>).applicationId as string)
          : undefined,
      claims: payload as Record<string, unknown>,
    };
    req.auth = auth;

    // Reached the next middleware (Phase 02 Postman: "Valid token -> next").
    next();
  } catch (err) {
    if (err instanceof TokenExpiredError) {
      unauthenticated(req, res, 'token_expired');
      return;
    }
    if (err instanceof NotBeforeError) {
      unauthenticated(req, res, 'token_not_active');
      return;
    }
    if (err instanceof JsonWebTokenError) {
      // Invalid signature / issuer / audience / malformed token.
      unauthenticated(req, res, `invalid_token:${err.message}`);
      return;
    }
    unauthenticated(req, res, 'verification_error');
  }
}
