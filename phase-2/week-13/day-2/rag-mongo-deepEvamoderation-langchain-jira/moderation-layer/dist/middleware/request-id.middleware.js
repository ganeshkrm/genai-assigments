"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.requestIdMiddleware = requestIdMiddleware;
const crypto_1 = require("crypto");
/**
 * Request ID middleware (Phase 01 build item).
 *
 * Every response carries a requestId (architecture §6.3 envelope + §8 Postman
 * check "Verify response contains requestId"). Honours an inbound
 * X-Correlation-Id (architecture §8 common headers) when present, otherwise
 * generates one. The id is echoed back in the X-Request-Id header.
 */
function requestIdMiddleware(req, res, next) {
    const incoming = (req.header('X-Correlation-Id') || req.header('X-Request-Id') || '').trim();
    const requestId = incoming !== '' ? incoming : `req_${(0, crypto_1.randomUUID)()}`;
    req.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);
    next();
}
//# sourceMappingURL=request-id.middleware.js.map