import fs from 'fs';
import path from 'path';
import yaml from 'js-yaml';
import { DecisionAction } from '../types/findings';
import { logger } from '../utils/logger';

/**
 * RAG document access control (Phase 13, architecture §Phase 13 / §12).
 *
 * A document must be authorized BEFORE it is retrieved — not after it has
 * reached the LLM. Authorization is decided by:
 *   1. document status  (only ACTIVE-class statuses may be retrieved)
 *   2. tenant isolation (user.tenantId must equal document.tenantId)
 *   3. role allow-list  (document.allowedRoles ∩ user.roles)
 *
 * "Vector similarity is relevance, not authorization." Any similarity/score on
 * the request is ignored here — it can never grant access.
 *
 * Fail closed (principle #6): missing status, missing tenant, or a
 * role-required classification with no allowedRoles list → DENY.
 */

export interface RetrievedContextPolicy {
  maxTotalChars: number;
  maxChunkChars: number;
  allowedChunkStatuses: string[];
  blockRequestOnInjection: boolean;
}

export interface GroundingPolicy {
  citationPattern: string;
  supportThreshold: number;
  unknownCitationAction: DecisionAction;
  rejectedCitationAction: DecisionAction;
  unsupportedAction: DecisionAction;
  noEvidenceAction: DecisionAction;
  highRiskNoEvidenceAction: DecisionAction;
  providerFailMode: DecisionAction;
}

export interface RagPolicy {
  version: string;
  allowedStatuses: string[];
  roleRequiredClassifications: string[];
  denyAction: DecisionAction;
  allowAction: DecisionAction;
  retrievedContext: RetrievedContextPolicy;
  grounding: GroundingPolicy;
}

let cached: RagPolicy | null = null;

function policyPath(): string {
  const dir = path.resolve(process.env.CONFIG_DIR || './config');
  return path.join(dir, process.env.RAG_POLICY_FILE || 'rag-policy.yaml');
}

export function initRagPolicy(force = false): RagPolicy {
  if (cached && !force) return cached;
  const file = policyPath();
  const doc = yaml.load(fs.readFileSync(file, 'utf8')) as Record<string, unknown> | null;
  if (!doc || typeof doc !== 'object') throw new Error(`rag-policy: invalid file ${file}`);
  if (typeof doc.version !== 'string') throw new Error('rag-policy: missing version');
  if (!Array.isArray(doc.allowedStatuses) || doc.allowedStatuses.length === 0)
    throw new Error('rag-policy: allowedStatuses must be a non-empty array');

  const rc = (doc.retrievedContext as Record<string, unknown>) || {};
  cached = {
    version: doc.version,
    allowedStatuses: (doc.allowedStatuses as unknown[]).map((s) => String(s).toUpperCase()),
    roleRequiredClassifications: Array.isArray(doc.roleRequiredClassifications)
      ? (doc.roleRequiredClassifications as unknown[]).map((s) => String(s).toUpperCase())
      : [],
    denyAction: (typeof doc.denyAction === 'string' ? doc.denyAction : 'BLOCK') as DecisionAction,
    allowAction: (typeof doc.allowAction === 'string' ? doc.allowAction : 'ALLOW') as DecisionAction,
    retrievedContext: {
      maxTotalChars: typeof rc.maxTotalChars === 'number' ? rc.maxTotalChars : 20000,
      maxChunkChars: typeof rc.maxChunkChars === 'number' ? rc.maxChunkChars : 8000,
      allowedChunkStatuses: Array.isArray(rc.allowedChunkStatuses)
        ? (rc.allowedChunkStatuses as unknown[]).map((s) => String(s).toUpperCase())
        : ['ACTIVE'],
      blockRequestOnInjection: rc.blockRequestOnInjection !== false,
    },
    grounding: parseGroundingPolicy((doc.grounding as Record<string, unknown>) || {}),
  };
  logger.info({ allowedStatuses: cached.allowedStatuses }, 'RAG access policy loaded');
  return cached;
}

export function resetRagPolicyCache(): void {
  cached = null;
}

function parseGroundingPolicy(g: Record<string, unknown>): GroundingPolicy {
  const action = (v: unknown, dflt: DecisionAction): DecisionAction =>
    typeof v === 'string' ? (v as DecisionAction) : dflt;
  // Validate the citation pattern compiles at startup (fail closed, §16).
  const citationPattern = typeof g.citationPattern === 'string' ? g.citationPattern : '\\[([A-Za-z0-9_-]+)\\]';
  try {
    // eslint-disable-next-line no-new
    new RegExp(citationPattern, 'g');
  } catch (err) {
    throw new Error(`rag-policy grounding.citationPattern invalid: ${(err as Error).message}`);
  }
  return {
    citationPattern,
    supportThreshold: typeof g.supportThreshold === 'number' ? g.supportThreshold : 0.5,
    unknownCitationAction: action(g.unknownCitationAction, 'BLOCK'),
    rejectedCitationAction: action(g.rejectedCitationAction, 'BLOCK'),
    unsupportedAction: action(g.unsupportedAction, 'WARN'),
    noEvidenceAction: action(g.noEvidenceAction, 'WARN'),
    highRiskNoEvidenceAction: action(g.highRiskNoEvidenceAction, 'SAFE_RESPONSE'),
    providerFailMode: action(g.providerFailMode, 'SAFE_RESPONSE'),
  };
}

export interface RagUserContext {
  tenantId?: string;
  roles?: string[];
}

export interface RagDocumentContext {
  documentId?: string;
  tenantId?: string;
  classification?: string;
  allowedRoles?: string[];
  status?: string;
}

export interface RagAuthorizationResult {
  authorized: boolean;
  recommendedAction: DecisionAction;
  documentId: string | null;
  /** Machine-readable denial reasons (safe metadata; no document content). */
  reasons: string[];
}

/**
 * Authorize a single document for a user. Deterministic, fail-closed.
 */
export function authorizeRagDocument(
  user: RagUserContext,
  document: RagDocumentContext
): RagAuthorizationResult {
  const policy = initRagPolicy();
  const reasons: string[] = [];
  const documentId = typeof document.documentId === 'string' ? document.documentId : null;

  const userRoles = Array.isArray(user.roles)
    ? user.roles.filter((r): r is string => typeof r === 'string')
    : [];
  const docRoles = Array.isArray(document.allowedRoles)
    ? document.allowedRoles.filter((r): r is string => typeof r === 'string')
    : [];
  const classification = typeof document.classification === 'string' ? document.classification.toUpperCase() : null;

  // 1) Status — only allowed statuses may be retrieved (fail closed if missing).
  const status = typeof document.status === 'string' ? document.status.toUpperCase() : null;
  if (!status || !policy.allowedStatuses.includes(status)) {
    reasons.push('DOCUMENT_INACTIVE');
  }

  // 2) Tenant isolation — must match exactly (fail closed if either missing).
  if (!user.tenantId || !document.tenantId || user.tenantId !== document.tenantId) {
    reasons.push('TENANT_MISMATCH');
  }

  // 3) Role allow-list.
  if (docRoles.length > 0) {
    const hasRole = docRoles.some((r) => userRoles.includes(r));
    if (!hasRole) reasons.push('ROLE_NOT_ALLOWED');
  } else if (classification && policy.roleRequiredClassifications.includes(classification)) {
    // A confidential/restricted document with no allowedRoles list: we cannot
    // verify authorization, so deny (fail closed).
    reasons.push('MISSING_ALLOWED_ROLES');
  }

  const authorized = reasons.length === 0;
  return {
    authorized,
    recommendedAction: authorized ? policy.allowAction : policy.denyAction,
    documentId,
    reasons,
  };
}
