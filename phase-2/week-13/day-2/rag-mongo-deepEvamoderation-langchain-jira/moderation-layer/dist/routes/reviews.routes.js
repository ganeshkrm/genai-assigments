"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.reviewsRouter = void 0;
const express_1 = require("express");
const auth_middleware_1 = require("../middleware/auth.middleware");
const rbac_middleware_1 = require("../middleware/rbac.middleware");
const config_loader_1 = require("../utils/config-loader");
const audit_service_1 = require("../audit/audit.service");
const review_store_1 = require("../reviews/review.store");
/**
 * Human-escalation + reviewer routes (Phase 20, architecture §Phase 20).
 *
 *  - POST /api/v1/reviews        (moderation.user)     create an escalation review
 *  - GET  /api/v1/reviews        (moderation.reviewer) list reviews
 *  - GET  /api/v1/reviews/:id    (moderation.reviewer) fetch one review
 *
 * The reviewer endpoints require the reviewer role (§ "Reviewer endpoint
 * requires reviewer role"). Reviews hold safe metadata only; the originating
 * requestId is preserved for correlation.
 */
exports.reviewsRouter = (0, express_1.Router)();
const VALID_ACTIONS = ['ALLOW', 'WARN', 'MASK', 'SAFE_RESPONSE', 'ESCALATE', 'BLOCK'];
exports.reviewsRouter.post('/reviews', auth_middleware_1.authMiddleware, (0, rbac_middleware_1.requireRoles)(rbac_middleware_1.ROLES.USER), (req, res) => {
    const body = (req.body ?? {});
    // Default to ESCALATE (escalated case); accept any valid action if supplied.
    const decision = typeof body.decision === 'string' && VALID_ACTIONS.includes(body.decision)
        ? body.decision
        : 'ESCALATE';
    const findings = (0, audit_service_1.summarizeFindings)(Array.isArray(body.findings) ? body.findings : []);
    const review = (0, review_store_1.createReview)({
        decision,
        requestId: typeof body.originalRequestId === 'string' ? body.originalRequestId : req.requestId,
        subjectId: req.auth?.subject ?? null,
        applicationId: req.auth?.applicationId ?? null,
        policyVersion: (0, config_loader_1.loadConfig)().policyVersion,
        findings,
    });
    // Make the audit event for this request carry the review id + decision.
    (0, audit_service_1.recordAudit)(res, { decision, findings, reviewId: review.reviewId });
    res.status(201).json({
        requestId: req.requestId,
        reviewId: review.reviewId,
        status: review.status,
        decision: review.decision,
    });
});
exports.reviewsRouter.get('/reviews', auth_middleware_1.authMiddleware, (0, rbac_middleware_1.requireRoles)(rbac_middleware_1.ROLES.REVIEWER), (req, res) => {
    const raw = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : undefined;
    const status = raw === 'PENDING' || raw === 'RESOLVED' ? raw : undefined;
    res.status(200).json({ requestId: req.requestId, reviews: (0, review_store_1.listReviews)(status) });
});
exports.reviewsRouter.get('/reviews/:id', auth_middleware_1.authMiddleware, (0, rbac_middleware_1.requireRoles)(rbac_middleware_1.ROLES.REVIEWER), (req, res) => {
    const review = (0, review_store_1.getReview)(req.params.id);
    if (!review) {
        res.status(404).json({ requestId: req.requestId, error: 'NOT_FOUND' });
        return;
    }
    res.status(200).json({ requestId: req.requestId, review });
});
//# sourceMappingURL=reviews.routes.js.map