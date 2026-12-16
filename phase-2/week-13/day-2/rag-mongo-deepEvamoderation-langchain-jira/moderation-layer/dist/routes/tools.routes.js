"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.toolsRouter = void 0;
const express_1 = require("express");
const auth_middleware_1 = require("../middleware/auth.middleware");
const rbac_middleware_1 = require("../middleware/rbac.middleware");
const tool_authorization_service_1 = require("../tools/tool-authorization.service");
/**
 * Agent / tool-action routes (architecture §Phase 16).
 *
 * The caller is the agent runtime (authenticated with moderation.user). The
 * END-user's authorization context (roles, tenantId) travels in the body, as in
 * the RAG routes — the decision is about the acting user, not the service token.
 *
 * Phase 16: POST /api/v1/tools/validate-action
 */
exports.toolsRouter = (0, express_1.Router)();
exports.toolsRouter.post('/tools/validate-action', auth_middleware_1.authMiddleware, (0, rbac_middleware_1.requireRoles)(rbac_middleware_1.ROLES.USER), (req, res) => {
    const body = (req.body ?? {});
    const missing = [];
    if (typeof body.tool !== 'string')
        missing.push('tool');
    if (typeof body.action !== 'string')
        missing.push('action');
    if (missing.length > 0) {
        res.status(400).json({ requestId: req.requestId, error: 'INVALID_REQUEST', fields: missing });
        return;
    }
    const result = (0, tool_authorization_service_1.validateToolAction)(body);
    res.status(200).json({ requestId: req.requestId, ...result });
});
//# sourceMappingURL=tools.routes.js.map