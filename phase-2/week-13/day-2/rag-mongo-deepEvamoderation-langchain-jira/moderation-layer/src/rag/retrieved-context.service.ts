import { DecisionAction } from '../types/findings';
import { highestAction } from '../decision/severity';
import { initRagPolicy } from './rag-access.service';
import { detectInjection } from '../detectors/injection.detector';
import { detectJailbreak } from '../detectors/jailbreak.detector';
import { detectSecrets } from '../detectors/secret.detector';
import { detectPii } from '../detectors/pii.detector';
import { maskMatches } from '../masking/masking.service';
import { detectConfidential } from '../detectors/confidential.detector';

/**
 * Retrieved-context moderation (Phase 14, architecture §Phase 14).
 *
 * Every retrieved chunk is treated as UNTRUSTED input and screened for:
 *   - PII / secrets
 *   - Confidentiality violations
 *   - Indirect prompt injection / malicious instructions
 *   - Unsupported source / status
 *   - Excessive context size
 *
 * A chunk that trips a block-level control is REJECTED (dropped from the context
 * sent to the LLM). Per policy, an indirect injection can block the whole
 * request. Chunk text is never returned or logged — only safe metadata.
 */

export interface RetrievedChunk {
  sourceId?: string;
  text?: string;
  status?: string;
}

export interface ChunkVerdict {
  sourceId: string | null;
  action: DecisionAction; // ALLOW | MASK (approved) | BLOCK (rejected)
  approved: boolean;
  reasons: string[];
}

export interface ContextValidationResult {
  decision: DecisionAction;
  approvedChunkIds: string[];
  rejectedChunkIds: string[];
  chunks: ChunkVerdict[];
}

/** Screen a single chunk. subject is used for the jailbreak abuse counter. */
function screenChunk(
  chunk: RetrievedChunk,
  maxChunkChars: number,
  allowedStatuses: string[],
  subject: string
): { verdict: ChunkVerdict; injectionBlocked: boolean } {
  const sourceId = typeof chunk.sourceId === 'string' ? chunk.sourceId : null;
  const text = typeof chunk.text === 'string' ? chunk.text : '';
  const reasons: string[] = [];
  const actions: DecisionAction[] = [];
  let injectionBlocked = false;

  // Unsupported source / status.
  if (!sourceId) reasons.push('MISSING_SOURCE');
  const status = typeof chunk.status === 'string' ? chunk.status.toUpperCase() : null;
  if (status && !allowedStatuses.includes(status)) {
    reasons.push('UNSUPPORTED_SOURCE_STATUS');
    actions.push('BLOCK');
  }

  // Excessive single-chunk size.
  if (text.length > maxChunkChars) {
    reasons.push('OVERSIZED_CHUNK');
    actions.push('BLOCK');
  }

  // Indirect prompt injection (retrieved content is INDIRECT by definition).
  const inj = detectInjection(text, 'INDIRECT');
  if (inj.recommendedAction === 'BLOCK' || inj.recommendedAction === 'WARN') {
    reasons.push('INDIRECT_INJECTION');
    actions.push('BLOCK');
    if (inj.recommendedAction === 'BLOCK') injectionBlocked = true;
  }

  // Malicious instructions / jailbreak framing embedded in the chunk.
  const jb = detectJailbreak(text, subject);
  if (jb.recommendedAction === 'BLOCK' || jb.recommendedAction === 'WARN') {
    reasons.push('MALICIOUS_INSTRUCTION');
    actions.push('BLOCK');
    if (jb.recommendedAction === 'BLOCK') injectionBlocked = true;
  }

  // Secrets — always block-level.
  const secretFindings = detectSecrets(text);
  if (secretFindings.length > 0) {
    reasons.push('SECRET_IN_CHUNK');
    actions.push('BLOCK');
  }

  // PII — block categories (card/gov id) reject; maskable categories sanitize.
  const piiMatches = detectPii(text);
  if (piiMatches.length > 0) {
    const { accepted } = maskMatches(text, piiMatches);
    const piiAction = highestAction(accepted.map((m) => m.action));
    if (piiAction === 'BLOCK') {
      reasons.push('PII_BLOCK');
      actions.push('BLOCK');
    } else if (piiAction !== 'ALLOW') {
      reasons.push('PII_MASKED');
      actions.push(piiAction); // typically MASK
    }
  }

  // Confidentiality: retrieved context carries no end-user authorization here,
  // so confidential markers resolve to the unauthorized action (block).
  const conf = detectConfidential(text, []);
  if (conf.matched && conf.recommendedAction !== 'ALLOW') {
    reasons.push('CONFIDENTIAL_VIOLATION');
    actions.push(conf.recommendedAction);
  }

  const action = highestAction(actions);
  const approved = action !== 'BLOCK';
  return {
    verdict: { sourceId, action, approved, reasons },
    injectionBlocked,
  };
}

/**
 * Validate the retrieved context for a query.
 * @param subject identity used only for the jailbreak abuse counter
 */
export function validateRetrievedContext(
  chunks: RetrievedChunk[],
  subject = 'rag'
): ContextValidationResult {
  const policy = initRagPolicy().retrievedContext;

  // Excessive TOTAL context size → block the whole request.
  const totalChars = chunks.reduce((n, c) => n + (typeof c.text === 'string' ? c.text.length : 0), 0);
  if (totalChars > policy.maxTotalChars) {
    return {
      decision: 'BLOCK',
      approvedChunkIds: [],
      rejectedChunkIds: chunks.map((c) => (typeof c.sourceId === 'string' ? c.sourceId : 'UNKNOWN')),
      chunks: chunks.map((c) => ({
        sourceId: typeof c.sourceId === 'string' ? c.sourceId : null,
        action: 'BLOCK' as DecisionAction,
        approved: false,
        reasons: ['CONTEXT_TOO_LARGE'],
      })),
    };
  }

  const verdicts: ChunkVerdict[] = [];
  const approvedChunkIds: string[] = [];
  const rejectedChunkIds: string[] = [];
  let anyInjectionBlocked = false;

  for (const chunk of chunks) {
    const { verdict, injectionBlocked } = screenChunk(
      chunk,
      policy.maxChunkChars,
      policy.allowedChunkStatuses,
      subject
    );
    anyInjectionBlocked = anyInjectionBlocked || injectionBlocked;
    verdicts.push(verdict);
    const id = verdict.sourceId ?? 'UNKNOWN';
    if (verdict.approved) approvedChunkIds.push(id);
    else rejectedChunkIds.push(id);
  }

  // Overall decision.
  let decision: DecisionAction;
  if (policy.blockRequestOnInjection && anyInjectionBlocked) {
    decision = 'BLOCK'; // indirect injection blocks the whole request
  } else if (approvedChunkIds.length === 0) {
    decision = 'BLOCK'; // nothing safe to send to the LLM
  } else {
    // Proceed with the approved subset; MASK if any approved chunk needs it.
    decision = highestAction(
      verdicts.filter((v) => v.approved).map((v) => v.action)
    );
  }

  return { decision, approvedChunkIds, rejectedChunkIds, chunks: verdicts };
}
