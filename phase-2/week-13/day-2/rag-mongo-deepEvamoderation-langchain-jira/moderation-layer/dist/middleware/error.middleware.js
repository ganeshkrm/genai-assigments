"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AppError = void 0;
exports.notFoundHandler = notFoundHandler;
exports.errorHandler = errorHandler;
const logger_1 = require("../utils/logger");
/**
 * Central error handler + 404 handler (Phase 01 build items).
 *
 * Architecture requirements:
 *  - §15.2 "Do Not Leak Internal Details" — production errors must NOT expose
 *    stack traces, file paths, regex source, etc.
 *  - Phase 01 Postman check: "Unknown route → 404 with no stack trace".
 *  - Safe error shape: { requestId, error }.
 */
class AppError extends Error {
    constructor(statusCode, code, message, details) {
        super(message || code);
        this.statusCode = statusCode;
        this.code = code;
        this.details = details;
    }
}
exports.AppError = AppError;
/** 404 handler for unknown routes. Must be registered after all routes. */
function notFoundHandler(req, res) {
    res.status(404).json({
        requestId: req.requestId,
        error: 'NOT_FOUND',
    });
}
/** Central error handler. Must be registered last. */
function errorHandler(err, req, res, 
// eslint-disable-next-line @typescript-eslint/no-unused-vars
_next) {
    // body-parser errors (malformed JSON, oversized body) arrive here.
    const anyErr = err;
    if (anyErr?.type === 'entity.parse.failed') {
        res.status(400).json({ requestId: req.requestId, error: 'INVALID_REQUEST' });
        return;
    }
    if (anyErr?.type === 'entity.too.large') {
        // Payload limits are configured in Phase 06; map to the standard 413.
        res.status(413).json({ requestId: req.requestId, error: 'BLOCK' });
        return;
    }
    const isAppError = err instanceof AppError;
    const statusCode = isAppError ? err.statusCode : 500;
    const code = isAppError ? err.code : 'GUARDRAIL_PROCESSING_FAILED';
    // Log full detail server-side (safe: logger redacts sensitive paths).
    logger_1.logger.error({
        requestId: req.requestId,
        statusCode,
        code,
        err: err instanceof Error ? { message: err.message, stack: err.stack } : err,
    }, 'Request error');
    // Client response never leaks internals (§15.2).
    const body = {
        requestId: req.requestId,
        error: code,
    };
    // Only safe, structured validation detail is surfaced (used by later phases).
    if (isAppError && err.details !== undefined) {
        body.details = err.details;
    }
    res.status(statusCode).json(body);
}
//# sourceMappingURL=error.middleware.js.map