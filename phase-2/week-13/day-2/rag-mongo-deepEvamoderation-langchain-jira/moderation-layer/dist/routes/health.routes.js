"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.healthRouter = void 0;
const express_1 = require("express");
const config_loader_1 = require("../utils/config-loader");
/**
 * Health + readiness endpoints (Phase 01).
 *
 *  GET /health  -> liveness: the process is up and can serve.
 *  GET /ready   -> readiness: required security configuration is loaded and
 *                  validated. If a required config file is broken/missing,
 *                  this MUST NOT report READY (Phase 01 Postman check).
 */
exports.healthRouter = (0, express_1.Router)();
exports.healthRouter.get('/health', (_req, res) => {
    res.status(200).json({
        status: 'UP',
        service: 'genai-guardrail-gateway',
    });
});
exports.healthRouter.get('/ready', (_req, res) => {
    const cfg = (0, config_loader_1.loadConfig)();
    if (!cfg.ready) {
        // Fail safely: not ready => 503, and no policyVersion claim.
        res.status(503).json({
            status: 'NOT_READY',
            reason: 'CONFIGURATION_INVALID',
            errorCount: cfg.errors.length,
        });
        return;
    }
    res.status(200).json({
        status: 'READY',
        policyVersion: cfg.policyVersion,
    });
});
//# sourceMappingURL=health.routes.js.map