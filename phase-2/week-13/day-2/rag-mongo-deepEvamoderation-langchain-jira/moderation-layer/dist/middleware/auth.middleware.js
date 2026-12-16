"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.authMiddleware = authMiddleware;
const jsonwebtoken_1 = __importStar(require("jsonwebtoken"));
const logger_1 = require("../utils/logger");
function getAuthConfig() {
    return {
        profile: (process.env.AUTH_PROFILE || 'local').toLowerCase(),
        secret: process.env.JWT_SECRET,
        issuer: process.env.JWT_ISSUER,
        audience: process.env.JWT_AUDIENCE,
    };
}
function unauthenticated(req, res, reason) {
    // Log the REASON (safe) but never the token value.
    logger_1.logger.warn({ requestId: req.requestId, reason }, 'Authentication failed');
    res.status(401).json({
        requestId: req.requestId,
        error: 'UNAUTHENTICATED',
    });
}
function extractRoles(payload) {
    const raw = payload.roles ?? payload.role;
    if (Array.isArray(raw))
        return raw.filter((r) => typeof r === 'string');
    if (typeof raw === 'string' && raw.trim() !== '')
        return raw.split(/[\s,]+/).filter(Boolean);
    return [];
}
function authMiddleware(req, res, next) {
    const cfg = getAuthConfig();
    // Fail closed: auth misconfigured => do not allow anonymous passage.
    if (!cfg.secret) {
        logger_1.logger.error({ requestId: req.requestId }, 'Auth misconfigured: no JWT verification key available; failing closed');
        res.status(503).json({
            requestId: req.requestId,
            error: 'GUARDRAIL_PROCESSING_FAILED',
        });
        return;
    }
    const header = req.header('Authorization') || req.header('authorization') || '';
    const match = /^Bearer\s+(.+)$/i.exec(header.trim());
    if (!match) {
        unauthenticated(req, res, 'missing_or_malformed_authorization_header');
        return;
    }
    const token = match[1].trim();
    if (token === '') {
        unauthenticated(req, res, 'empty_bearer_token');
        return;
    }
    try {
        const verifyOptions = { algorithms: ['HS256'] };
        if (cfg.issuer)
            verifyOptions.issuer = cfg.issuer;
        if (cfg.audience)
            verifyOptions.audience = cfg.audience;
        const decoded = jsonwebtoken_1.default.verify(token, cfg.secret, verifyOptions);
        if (typeof decoded === 'string' || !decoded) {
            unauthenticated(req, res, 'unexpected_token_payload');
            return;
        }
        const payload = decoded;
        const subject = typeof payload.sub === 'string' ? payload.sub : '';
        if (subject === '') {
            unauthenticated(req, res, 'missing_subject_claim');
            return;
        }
        const auth = {
            subject,
            roles: extractRoles(payload),
            applicationId: typeof payload.applicationId === 'string'
                ? payload.applicationId
                : undefined,
            claims: payload,
        };
        req.auth = auth;
        // Reached the next middleware (Phase 02 Postman: "Valid token -> next").
        next();
    }
    catch (err) {
        if (err instanceof jsonwebtoken_1.TokenExpiredError) {
            unauthenticated(req, res, 'token_expired');
            return;
        }
        if (err instanceof jsonwebtoken_1.NotBeforeError) {
            unauthenticated(req, res, 'token_not_active');
            return;
        }
        if (err instanceof jsonwebtoken_1.JsonWebTokenError) {
            // Invalid signature / issuer / audience / malformed token.
            unauthenticated(req, res, `invalid_token:${err.message}`);
            return;
        }
        unauthenticated(req, res, 'verification_error');
    }
}
//# sourceMappingURL=auth.middleware.js.map