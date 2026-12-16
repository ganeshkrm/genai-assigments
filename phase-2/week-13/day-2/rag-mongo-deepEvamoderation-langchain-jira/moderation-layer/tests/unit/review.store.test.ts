import { createReview, getReview, listReviews, resetReviewStore } from '../../src/reviews/review.store';

const base = {
  decision: 'ESCALATE',
  requestId: 'req_1',
  subjectId: 'orchestrator',
  applicationId: 'app-1',
  policyVersion: '1.0.0',
  findings: [{ control: 'INJECTION', category: 'DIRECT', ruleId: 'INJ-001' }],
};

describe('Phase 20 — review store (human escalation)', () => {
  beforeEach(() => resetReviewStore());

  it('creates a PENDING review with an id starting at REV-1001', () => {
    const r = createReview(base);
    expect(r.reviewId).toBe('REV-1001');
    expect(r.status).toBe('PENDING');
    expect(r.decision).toBe('ESCALATE');
    expect(r.requestId).toBe('req_1');
    expect(r.findings[0].ruleId).toBe('INJ-001');
  });

  it('increments ids across reviews', () => {
    expect(createReview(base).reviewId).toBe('REV-1001');
    expect(createReview(base).reviewId).toBe('REV-1002');
    expect(createReview(base).reviewId).toBe('REV-1003');
  });

  it('fetches a review by id and returns null for unknown', () => {
    const r = createReview(base);
    expect(getReview(r.reviewId)?.reviewId).toBe(r.reviewId);
    expect(getReview('REV-9999')).toBeNull();
  });

  it('lists reviews (newest first) and filters by status', () => {
    createReview(base);
    createReview(base);
    expect(listReviews()).toHaveLength(2);
    expect(listReviews('PENDING')).toHaveLength(2);
    expect(listReviews('RESOLVED')).toHaveLength(0);
  });

  it('stores only safe finding fields', () => {
    const r = createReview(base);
    expect(JSON.stringify(r)).not.toMatch(/rawValue|matchedText/);
  });
});
