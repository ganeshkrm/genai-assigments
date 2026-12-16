"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TimeoutError = void 0;
exports.withTimeout = withTimeout;
exports.requestTimeout = requestTimeout;
const logger_1 = require("./logger");
/**
 * Timeout budget utilities (Phase 06).
 *
 * Architecture: every request/adapter has a timeout budget; on timeout the
 * gateway fails safely (§15.1). withTimeout wraps any async operation; the
 * request-timeout middleware caps total request processing time and responds
 * 503 (fail-safe, do not forward) if the budget is exceeded.
 */
class TimeoutError extends Error {
    constructor(message = 'TIMEOUT') {
        super(message);
        this.name = 'TimeoutError';
    }
}
exports.TimeoutError = TimeoutError;
function withTimeout(operation, ms, label = 'operation') {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            reject(new TimeoutError(`${label} exceeded ${ms}ms budget`));
        }, ms);
        operation.then((value) => {
            clearTimeout(timer);
            resolve(value);
        }, (err) => {
            clearTimeout(timer);
            reject(err);
        });
    });
}
/** Express middleware enforcing a per-request processing budget. */
function requestTimeout(budgetMs) {
    return function (req, res, next) {
        const timer = setTimeout(() => {
            if (!res.headersSent) {
                logger_1.logger.error({ requestId: req.requestId, budgetMs }, 'Request exceeded timeout budget; failing safe');
                res.status(503).json({
                    requestId: req.requestId,
                    error: 'GUARDRAIL_PROCESSING_FAILED',
                });
            }
        }, budgetMs);
        res.on('finish', () => clearTimeout(timer));
        res.on('close', () => clearTimeout(timer));
        next();
    };
}
//# sourceMappingURL=timeout.js.map