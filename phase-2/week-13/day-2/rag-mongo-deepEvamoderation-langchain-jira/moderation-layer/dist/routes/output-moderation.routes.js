"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.outputModerationRouter = void 0;
const express_1 = require("express");
const auth_middleware_1 = require("../middleware/auth.middleware");
const rbac_middleware_1 = require("../middleware/rbac.middleware");
const output_moderation_service_1 = require("../moderation/output-moderation.service");
/**
 * Output moderation route (architecture §Phase 18).
 *
 * POST /api/v1/moderate/output — independently re-validate generated content
 * before it is delivered to the caller. Raw content is never echoed back; only a
 * masked copy of deliverable output (when masking was applied) is returned.
 */
exports.outputModerationRouter = (0, express_1.Router)();
exports.outputModerationRouter.post('/moderate/output', auth_middleware_1.authMiddleware, (0, rbac_middleware_1.requireRoles)(rbac_middleware_1.ROLES.USER), (req, res) => {
    const body = (req.body ?? {});
    if (typeof body.content !== 'string' || body.content.length === 0) {
        res.status(400).json({ requestId: req.requestId, error: 'INVALID_REQUEST', fields: ['content'] });
        return;
    }
    const result = (0, output_moderation_service_1.moderateOutput)({
        content: body.content,
        roles: req.auth?.roles ?? [],
        tenantId: typeof body.tenantId === 'string' ? body.tenantId : null,
    });
    res.status(200).json({
        requestId: req.requestId,
        originalRequestId: typeof body.originalRequestId === 'string' ? body.originalRequestId : null,
        ...result,
    });
});
//# sourceMappingURL=output-moderation.routes.js.map