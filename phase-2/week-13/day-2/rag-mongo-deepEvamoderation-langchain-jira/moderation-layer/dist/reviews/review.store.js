"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createReview = createReview;
exports.getReview = getReview;
exports.listReviews = listReviews;
exports.resetReviewStore = resetReviewStore;
// Review ids start at REV-1001 (architecture example).
let counter = 1000;
const store = new Map();
function createReview(input) {
    counter += 1;
    const review = {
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
function getReview(reviewId) {
    return store.get(reviewId) ?? null;
}
function listReviews(status) {
    const all = Array.from(store.values());
    const filtered = status ? all.filter((r) => r.status === status) : all;
    // Newest first.
    return filtered.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}
/** Test-only: clear the store and reset the id counter. */
function resetReviewStore() {
    store.clear();
    counter = 1000;
}
//# sourceMappingURL=review.store.js.map