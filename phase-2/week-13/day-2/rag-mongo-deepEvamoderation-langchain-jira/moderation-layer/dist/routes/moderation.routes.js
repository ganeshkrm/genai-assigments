"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.moderationRouter = void 0;
const express_1 = require("express");
const auth_middleware_1 = require("../middleware/auth.middleware");
const rbac_middleware_1 = require("../middleware/rbac.middleware");
const request_validator_1 = require("../validators/request.validator");
const token_validator_1 = require("../validators/token.validator");
const moderation_controller_1 = require("../controllers/moderation.controller");
/**
 * Production-facing moderation routes (architecture §5.1).
 *
 * Phase 02: POST /api/v1/moderate is protected by authentication.
 * Phase 03: it additionally requires the moderation.user role.
 * Phase 05: request/schema validation runs before the handler.
 * Phase 06: input token-limit pre-check after validation.
 * Detectors (Phase 08+) layer on later.
 */
exports.moderationRouter = (0, express_1.Router)();
exports.moderationRouter.post('/moderate', auth_middleware_1.authMiddleware, (0, rbac_middleware_1.requireRoles)(rbac_middleware_1.ROLES.USER), request_validator_1.validateModerationRequest, token_validator_1.enforceInputTokenLimit, moderation_controller_1.moderate);
//# sourceMappingURL=moderation.routes.js.map