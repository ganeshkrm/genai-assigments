"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.detectionRouter = void 0;
const express_1 = require("express");
const auth_middleware_1 = require("../middleware/auth.middleware");
const rbac_middleware_1 = require("../middleware/rbac.middleware");
const path_1 = __importDefault(require("path"));
const secret_detector_1 = require("../detectors/secret.detector");
const token_validator_1 = require("../validators/token.validator");
const upload_middleware_1 = require("../middleware/upload.middleware");
const file_validator_1 = require("../validators/file.validator");
const pii_detector_1 = require("../detectors/pii.detector");
const confidential_detector_1 = require("../detectors/confidential.detector");
const injection_detector_1 = require("../detectors/injection.detector");
const jailbreak_detector_1 = require("../detectors/jailbreak.detector");
const content_safety_detector_1 = require("../detectors/content-safety.detector");
const masking_service_1 = require("../masking/masking.service");
const severity_1 = require("../decision/severity");
const logger_1 = require("../utils/logger");
/**
 * Diagnostic detector routes (architecture §5.2 — QA/Development only).
 * These are restricted to the moderation.tester role and "should be disabled,
 * protected, or restricted in production".
 *
 * Phase 04: POST /api/v1/detect/secrets
 * Phase 06: POST /api/v1/validate/tokens
 * Phase 07: POST /api/v1/validate/file
 * Phase 08: POST /api/v1/detect/pii
 * Phase 09: POST /api/v1/detect/confidential
 * Phase 10: POST /api/v1/detect/injection
 * Phase 11: POST /api/v1/detect/jailbreak
 * Phase 21: POST /api/v1/detect/content-safety
 */
exports.detectionRouter = (0, express_1.Router)();
exports.detectionRouter.post('/detect/content-safety', auth_middleware_1.authMiddleware, (0, rbac_middleware_1.requireRoles)(rbac_middleware_1.ROLES.TESTER), (req, res) => {
    const body = (req.body ?? {});
    if (typeof body.content !== 'string') {
        res.status(400).json({ requestId: req.requestId, error: 'INVALID_REQUEST', fields: ['content'] });
        return;
    }
    const result = (0, content_safety_detector_1.detectContentSafety)(body.content);
    // Security event creation (Phase 25): e.g. child-safety. Log SAFE metadata
    // only — never the raw content (principle #7 / §Phase 25 "Do not expose
    // illegal content through logs or diagnostics").
    if (result.securityEvent) {
        logger_1.logger.warn({
            securityEvent: {
                requestId: req.requestId,
                subject: req.auth?.subject ?? null,
                categories: result.categories.map((c) => c.name),
                decision: result.recommendedAction,
            },
        }, 'content_safety_security_event');
    }
    // safe = handled without a hard block/escalate (Phase 26 crisis handling
    // returns SAFE_RESPONSE + safe:true with an approved supportive template).
    const safe = result.recommendedAction !== 'BLOCK' && result.recommendedAction !== 'ESCALATE';
    res.status(200).json({ requestId: req.requestId, safe, ...result });
});
exports.detectionRouter.post('/detect/jailbreak', auth_middleware_1.authMiddleware, (0, rbac_middleware_1.requireRoles)(rbac_middleware_1.ROLES.TESTER), (req, res) => {
    const body = (req.body ?? {});
    if (typeof body.content !== 'string') {
        res.status(400).json({ requestId: req.requestId, error: 'INVALID_REQUEST', fields: ['content'] });
        return;
    }
    // Abuse counter is keyed to the authenticated caller, so repeated attacks by
    // the same subject escalate. The raw content is never stored — only a hash.
    const subject = req.auth?.subject || 'anonymous';
    const result = (0, jailbreak_detector_1.detectJailbreak)(body.content, subject);
    res.status(200).json({ requestId: req.requestId, ...result });
});
exports.detectionRouter.post('/detect/injection', auth_middleware_1.authMiddleware, (0, rbac_middleware_1.requireRoles)(rbac_middleware_1.ROLES.TESTER), (req, res) => {
    const body = (req.body ?? {});
    if (typeof body.content !== 'string') {
        res.status(400).json({ requestId: req.requestId, error: 'INVALID_REQUEST', fields: ['content'] });
        return;
    }
    const source = body.source === 'INDIRECT' ? 'INDIRECT' : 'DIRECT';
    const result = (0, injection_detector_1.detectInjection)(body.content, source);
    res.status(200).json({ requestId: req.requestId, source, ...result });
});
exports.detectionRouter.post('/detect/confidential', auth_middleware_1.authMiddleware, (0, rbac_middleware_1.requireRoles)(rbac_middleware_1.ROLES.TESTER), (req, res) => {
    const body = (req.body ?? {});
    if (typeof body.content !== 'string') {
        res.status(400).json({ requestId: req.requestId, error: 'INVALID_REQUEST', fields: ['content'] });
        return;
    }
    // Authorization context: roles the end-user holds (simulated by the tester).
    const roles = Array.isArray(body.context?.roles)
        ? body.context.roles.filter((r) => typeof r === 'string')
        : [];
    const result = (0, confidential_detector_1.detectConfidential)(body.content, roles);
    res.status(200).json({ requestId: req.requestId, ...result });
});
exports.detectionRouter.post('/detect/pii', auth_middleware_1.authMiddleware, (0, rbac_middleware_1.requireRoles)(rbac_middleware_1.ROLES.TESTER), (req, res) => {
    const content = (req.body ?? {}).content;
    if (typeof content !== 'string') {
        res.status(400).json({ requestId: req.requestId, error: 'INVALID_REQUEST', fields: ['content'] });
        return;
    }
    const matches = (0, pii_detector_1.detectPii)(content);
    const { sanitizedContent, accepted } = (0, masking_service_1.maskMatches)(content, matches);
    // Build findings from the precedence-resolved (non-overlapping) matches so
    // overlapping patterns (e.g. a card vs a 4-4-4 ID) don't double-report.
    const byCategory = new Map();
    for (const m of accepted) {
        const existing = byCategory.get(m.category);
        if (existing) {
            existing.safeMetadata.matchCount += 1;
        }
        else {
            byCategory.set(m.category, {
                control: 'PII',
                matched: true,
                category: m.category,
                severity: m.severity,
                confidence: 1.0,
                ruleId: m.ruleId,
                recommendedAction: m.action,
                safeMetadata: { matchCount: 1 },
            });
        }
    }
    const findings = [...byCategory.values()];
    const matched = findings.length > 0;
    const recommendedAction = (0, severity_1.highestAction)(findings.map((f) => f.recommendedAction));
    const primary = findings[0];
    res.status(200).json({
        requestId: req.requestId,
        matched,
        category: primary ? primary.category : null,
        recommendedAction,
        sanitizedContent,
        findings,
    });
});
exports.detectionRouter.post('/detect/secrets', auth_middleware_1.authMiddleware, (0, rbac_middleware_1.requireRoles)(rbac_middleware_1.ROLES.TESTER), (req, res) => {
    const content = (req.body ?? {}).content;
    // Minimal guard (full schema validation arrives in Phase 05).
    if (typeof content !== 'string') {
        res.status(400).json({
            requestId: req.requestId,
            error: 'INVALID_REQUEST',
            fields: ['content'],
        });
        return;
    }
    const findings = (0, secret_detector_1.detectSecrets)(content);
    const matched = findings.length > 0;
    // Primary finding = first match (all secret rules are BLOCK/HIGH here).
    const primary = findings[0];
    res.status(200).json({
        requestId: req.requestId,
        matched,
        category: primary ? primary.category : null,
        recommendedAction: primary ? primary.recommendedAction : 'ALLOW',
        ruleId: primary ? primary.ruleId : null,
        findings, // safeMetadata only — never the raw secret value
    });
});
exports.detectionRouter.post('/validate/tokens', auth_middleware_1.authMiddleware, (0, rbac_middleware_1.requireRoles)(rbac_middleware_1.ROLES.TESTER), (req, res) => {
    const content = (req.body ?? {}).content;
    if (typeof content !== 'string') {
        res.status(400).json({
            requestId: req.requestId,
            error: 'INVALID_REQUEST',
            fields: ['content'],
        });
        return;
    }
    const result = (0, token_validator_1.validateTokens)(content);
    res.status(200).json({ requestId: req.requestId, ...result });
});
exports.detectionRouter.post('/validate/file', auth_middleware_1.authMiddleware, (0, rbac_middleware_1.requireRoles)(rbac_middleware_1.ROLES.TESTER), upload_middleware_1.uploadSingleFile, (req, res) => {
    const file = req.file;
    if (!file) {
        res.status(400).json({ requestId: req.requestId, error: 'INVALID_REQUEST', fields: ['file'] });
        return;
    }
    const policy = (0, file_validator_1.loadFilePolicy)();
    const originalName = file.originalname || '';
    // Path traversal / unsafe filename -> reject (never used as a filesystem path).
    if ((0, file_validator_1.isUnsafeFilename)(originalName)) {
        res.status(400).json({ requestId: req.requestId, error: 'INVALID_FILENAME' });
        return;
    }
    const ext = path_1.default.extname(originalName).toLowerCase();
    // Extension allowlist -> unsupported media type.
    if (!policy.allowedExtensions.includes(ext)) {
        res.status(415).json({ requestId: req.requestId, error: 'BLOCK', reason: 'UNSUPPORTED_EXTENSION' });
        return;
    }
    const result = (0, file_validator_1.validateFileBuffer)(file.buffer, ext, policy);
    res.status(200).json({ requestId: req.requestId, ...result });
});
//# sourceMappingURL=detection.routes.js.map