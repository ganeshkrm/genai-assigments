"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.decisionRouter = void 0;
const express_1 = require("express");
const auth_middleware_1 = require("../middleware/auth.middleware");
const rbac_middleware_1 = require("../middleware/rbac.middleware");
const decision_engine_1 = require("../decision/decision-engine");
const audit_service_1 = require("../audit/audit.service");
/**
 * Combined decision route (architecture §Phase 17).
 *
 * Phase 17: POST /api/v1/decision — collapse detector/validator findings into
 * one deterministic outcome using the fixed action precedence.
 */
exports.decisionRouter = (0, express_1.Router)();
exports.decisionRouter.post('/decision', auth_middleware_1.authMiddleware, (0, rbac_middleware_1.requireRoles)(rbac_middleware_1.ROLES.USER), (req, res) => {
    const body = (req.body ?? {});
    if (!Array.isArray(body.findings)) {
        res.status(400).json({ requestId: req.requestId, error: 'INVALID_REQUEST', fields: ['findings'] });
        return;
    }
    try {
        const result = (0, decision_engine_1.combineDecision)(body.findings);
        (0, audit_service_1.recordAudit)(res, { decision: result.decision, findings: (0, audit_service_1.summarizeFindings)(body.findings) });
        res.status(200).json({ requestId: req.requestId, ...result });
    }
    catch (err) {
        if (err instanceof decision_engine_1.InvalidFindingError) {
            res.status(400).json({
                requestId: req.requestId,
                error: 'INVALID_REQUEST',
                fields: [`findings[${err.index}].recommendedAction`],
            });
            return;
        }
        throw err;
    }
});
//# sourceMappingURL=decision.routes.js.map