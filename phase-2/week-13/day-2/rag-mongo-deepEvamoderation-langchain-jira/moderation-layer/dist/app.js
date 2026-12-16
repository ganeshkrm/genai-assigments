"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createApp = createApp;
const express_1 = __importDefault(require("express"));
const helmet_1 = __importDefault(require("helmet"));
const pino_http_1 = __importDefault(require("pino-http"));
require("./types/request-context");
const logger_1 = require("./utils/logger");
const request_id_middleware_1 = require("./middleware/request-id.middleware");
const error_middleware_1 = require("./middleware/error.middleware");
const rate_limit_middleware_1 = require("./middleware/rate-limit.middleware");
const timeout_1 = require("./utils/timeout");
const token_validator_1 = require("./validators/token.validator");
const health_routes_1 = require("./routes/health.routes");
const moderation_routes_1 = require("./routes/moderation.routes");
const admin_routes_1 = require("./routes/admin.routes");
const detection_routes_1 = require("./routes/detection.routes");
const rag_routes_1 = require("./routes/rag.routes");
const tools_routes_1 = require("./routes/tools.routes");
const decision_routes_1 = require("./routes/decision.routes");
const output_moderation_routes_1 = require("./routes/output-moderation.routes");
const output_validation_routes_1 = require("./routes/output-validation.routes");
const reviews_routes_1 = require("./routes/reviews.routes");
const audit_middleware_1 = require("./middleware/audit.middleware");
/**
 * Express application assembly (Phase 01).
 *
 * Order matters:
 *   helmet (security headers, §3.1)
 *   -> request-id (so every log line + error carries a correlation id)
 *   -> http logger (redacting, §14)
 *   -> body parsing
 *   -> routes
 *   -> 404
 *   -> central error handler (last)
 */
function createApp() {
    const app = (0, express_1.default)();
    // Common HTTP security headers.
    app.use((0, helmet_1.default)());
    // Correlation id on every request/response.
    app.use(request_id_middleware_1.requestIdMiddleware);
    // Structured, redacting HTTP request logging.
    app.use((0, pino_http_1.default)({
        logger: logger_1.logger,
        genReqId: (req) => req.requestId,
        customProps: (req) => ({ requestId: req.requestId }),
    }));
    const tokenPolicy = (0, token_validator_1.loadTokenPolicy)();
    // JSON body parsing with a configured byte limit (Phase 06). Oversized body
    // -> entity.too.large -> 413 (handled in error middleware).
    app.use(express_1.default.json({ limit: tokenPolicy.maxRequestBytes }));
    // Health/readiness are not rate-limited or budget-capped.
    app.use('/', health_routes_1.healthRouter);
    // API surface: per-client/app rate limit (429) + per-request timeout budget.
    app.use('/api/v1', (0, rate_limit_middleware_1.buildRateLimiter)());
    app.use('/api/v1', (0, timeout_1.requestTimeout)(tokenPolicy.timeoutBudgetMs));
    // Safe audit event per API request (correlation + decision + timing + status).
    app.use('/api/v1', audit_middleware_1.auditMiddleware);
    app.use('/api/v1', moderation_routes_1.moderationRouter);
    app.use('/api/v1', admin_routes_1.adminRouter);
    app.use('/api/v1', detection_routes_1.detectionRouter);
    app.use('/api/v1', rag_routes_1.ragRouter);
    app.use('/api/v1', tools_routes_1.toolsRouter);
    app.use('/api/v1', decision_routes_1.decisionRouter);
    app.use('/api/v1', output_moderation_routes_1.outputModerationRouter);
    app.use('/api/v1', output_validation_routes_1.outputValidationRouter);
    app.use('/api/v1', reviews_routes_1.reviewsRouter);
    // Unknown route -> safe 404 (no stack trace).
    app.use(error_middleware_1.notFoundHandler);
    // Central error handler (must be last).
    app.use(error_middleware_1.errorHandler);
    return app;
}
//# sourceMappingURL=app.js.map