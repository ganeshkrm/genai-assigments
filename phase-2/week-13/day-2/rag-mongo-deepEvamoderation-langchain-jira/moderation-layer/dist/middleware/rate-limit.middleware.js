"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.buildRateLimiter = buildRateLimiter;
const express_rate_limit_1 = require("express-rate-limit");
const token_validator_1 = require("../validators/token.validator");
const logger_1 = require("../utils/logger");
/**
 * Per-client / application rate limiting (Phase 06).
 *
 * Architecture: prevent unbounded resource usage. Rate exceeded -> 429 (§6.4).
 * Keyed by application id (X-Application-Id) when present, else client IP.
 * Limits come from versioned config (token-policy.yaml -> rateLimit).
 */
function buildRateLimiter() {
    const policy = (0, token_validator_1.loadTokenPolicy)();
    return (0, express_rate_limit_1.rateLimit)({
        windowMs: policy.rateLimit.windowMs,
        limit: policy.rateLimit.maxRequests,
        standardHeaders: true,
        legacyHeaders: false,
        keyGenerator: (req) => {
            const appId = (req.header('X-Application-Id') || '').trim();
            if (appId !== '')
                return `app:${appId}`;
            return `ip:${req.ip || 'unknown'}`;
        },
        handler: (req, res) => {
            logger_1.logger.warn({ requestId: req.requestId }, 'Rate limit exceeded');
            res.status(429).json({
                requestId: req.requestId,
                error: 'RATE_LIMITED',
            });
        },
    });
}
//# sourceMappingURL=rate-limit.middleware.js.map