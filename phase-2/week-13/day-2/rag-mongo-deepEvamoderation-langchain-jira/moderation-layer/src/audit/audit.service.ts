import { Response } from 'express';
import { logger } from '../utils/logger';

/**
 * Audit & safe-logging service (Phase 20, architecture §Phase 20 / §14).
 *
 * Produces enough evidence for troubleshooting and governance WITHOUT leaking
 * sensitive data. An audit event is built by CONSTRUCTION from a fixed set of
 * safe fields — raw prompts, documents, secrets, keys, tokens, payment-card and
 * government-id values can never enter it, because this module never copies them
 * in. Findings are reduced to control / category / ruleId only.
 */

export interface AuditFindingSummary {
  control: string;
  category: string;
  ruleId: string | null;
}

export interface AuditEvent {
  requestId: string;
  timestamp: string; // ISO-8601
  /** Authenticated subject id, or pseudonymous id as policy permits. */
  subjectId: string | null;
  applicationId: string | null;
  policyVersion: string | null;
  /** Final decision for the request, when a handler recorded one. */
  decision: string | null;
  /** Finding categories + rule ids (never raw values). */
  findings: AuditFindingSummary[];
  processingTimeMs: number | null;
  httpStatus: number | null;
  /** Review id when the case was escalated. */
  reviewId: string | null;
}

/** What a handler may stash on res.locals for the audit middleware to emit. */
export interface AuditStash {
  decision?: string;
  findings?: AuditFindingSummary[];
  reviewId?: string;
}

/**
 * Reduce arbitrary finding-like objects to the SAFE audit fields. Any raw value
 * (matched text, secret, etc.) is dropped — only control/category/ruleId are
 * kept, satisfying "Audit event contains rule IDs but not raw secret".
 */
export function summarizeFindings(findings: unknown[]): AuditFindingSummary[] {
  if (!Array.isArray(findings)) return [];
  return findings.map((f) => {
    const o = (f ?? {}) as Record<string, unknown>;
    return {
      control: typeof o.control === 'string' ? o.control : 'UNKNOWN',
      category: typeof o.category === 'string' ? o.category : 'UNSPECIFIED',
      ruleId: typeof o.ruleId === 'string' ? o.ruleId : null,
    };
  });
}

/** Record decision / findings / reviewId for the audit middleware to emit. */
export function recordAudit(res: Response, data: AuditStash): void {
  const existing = (res.locals.audit as AuditStash | undefined) ?? {};
  res.locals.audit = { ...existing, ...data };
}

/** Emit one structured audit event (safe by construction). */
export function emitAudit(event: AuditEvent): void {
  // The event carries only safe fields; the logger's redaction list is a second
  // line of defense for anything logged elsewhere.
  logger.info({ audit: event }, 'audit');
}
