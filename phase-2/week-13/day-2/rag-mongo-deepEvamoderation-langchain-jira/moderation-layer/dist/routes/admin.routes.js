"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.adminRouter = void 0;
const express_1 = require("express");
const auth_middleware_1 = require("../middleware/auth.middleware");
const rbac_middleware_1 = require("../middleware/rbac.middleware");
const config_loader_1 = require("../utils/config-loader");
/**
 * Protected policy-administration routes (architecture §Phase 03, §5.2).
 *
 * GET /api/v1/admin/policy — returns the active moderation policy. Requires an
 * authenticated caller holding the moderation.admin role. Non-admins get 403
 * FORBIDDEN. The policy file contains thresholds/actions only (no secrets or
 * regex sources), so it is safe to return to an authorized admin.
 */
exports.adminRouter = (0, express_1.Router)();
exports.adminRouter.get('/admin/policy', auth_middleware_1.authMiddleware, (0, rbac_middleware_1.requireRoles)(rbac_middleware_1.ROLES.ADMIN), (req, res) => {
    const cfg = (0, config_loader_1.loadConfig)();
    res.status(200).json({
        requestId: req.requestId,
        policyVersion: cfg.policyVersion,
        policy: cfg.policy,
    });
});
//# sourceMappingURL=admin.routes.js.map