"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.logger = void 0;
const pino_1 = __importDefault(require("pino"));
/**
 * Structured logger with redaction (architecture §14 "Safe Logging Contract",
 * principle #7 "Do not log sensitive raw content").
 *
 * Phase 01 establishes the logger + a baseline redaction list. Later phases
 * (esp. Phase 04 / Phase 20) extend the redaction paths as new sensitive
 * fields are introduced. We NEVER log full raw prompts, secrets, keys, tokens,
 * payment-card or government-id values.
 */
const redactPaths = [
    'req.headers.authorization',
    'req.headers.cookie',
    'req.body.content', // never log raw submitted content by default
    'password',
    'apiKey',
    'api_key',
    'token',
    'secret',
    'privateKey',
    'private_key',
    'paymentCard',
    'governmentId',
];
exports.logger = (0, pino_1.default)({
    level: process.env.LOG_LEVEL || 'info',
    redact: {
        paths: redactPaths,
        censor: '[REDACTED]',
    },
    base: { service: 'genai-guardrail-gateway' },
    timestamp: pino_1.default.stdTimeFunctions.isoTime,
});
//# sourceMappingURL=logger.js.map