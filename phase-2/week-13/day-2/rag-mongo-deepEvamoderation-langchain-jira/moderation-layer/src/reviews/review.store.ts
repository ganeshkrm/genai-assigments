import { AuditFindingSummary } from '../audit/audit.service';

/**
 * Human-escalation review store (Phase 20, architecture §Phase 20).
 *
 * In-memory store of escalated cases awaiting human review. It holds only SAFE
 * metadata (ids, decision, policy version, finding categories + rule ids) — no
 * raw prompt, document or secret value. A real deployment would back this with
 * durable storage; the contract is identical.
 */

export type ReviewStatus = 'PENDING' | 'RESOLVED';

export interface Review {
  reviewId: string;
  status: ReviewStatus;
  decision: string;
  /** Correlates the review back to the originating request (§ "request correlation"). */
  requestId: string | null;
  subjectId: string | null;
  applicationId: string | null;
  policyVersion: string | null;
  findings: AuditFindingSummary[];
  createdAt: string; // ISO-8601
}

export interface CreateReviewInput {
  decision: string;
  requestId: string | null;
  subjectId: string | null;
  applicationId: string | null;
  policyVersion: string | null;
  findings: AuditFindingSummary[];
}

// Review ids start at REV-1001 (architecture example).
let counter = 1000;
const store = new Map<string, Review>();

export function createReview(input: CreateReviewInput): Review {
  counter += 1;
  const review: Review = {
    reviewId: `REV-${counter}`,
    status: 'PENDING',
    decision: input.decision,
    requestId: input.requestId,
    subjectId: input.subjectId,
    applicationId: input.applicationId,
    policyVersion: input.policyVersion,
    findings: input.findings,
    createdAt: new Date().toISOString(),
  };
  store.set(review.reviewId, review);
  return review;
}

export function getReview(reviewId: string): Review | null {
  return store.get(reviewId) ?? null;
}

export function listReviews(status?: ReviewStatus): Review[] {
  const all = Array.from(store.values());
  const filtered = status ? all.filter((r) => r.status === status) : all;
  // Newest first.
  return filtered.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

/** Test-only: clear the store and reset the id counter. */
export function resetReviewStore(): void {
  store.clear();
  counter = 1000;
}
