"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ragRouter = void 0;
const express_1 = require("express");
const auth_middleware_1 = require("../middleware/auth.middleware");
const rbac_middleware_1 = require("../middleware/rbac.middleware");
const rag_access_service_1 = require("../rag/rag-access.service");
const retrieved_context_service_1 = require("../rag/retrieved-context.service");
const groundedness_service_1 = require("../rag/groundedness.service");
/**
 * RAG guardrail routes (architecture §Phase 13+).
 *
 * The caller is the RAG application (authenticated with the moderation.user
 * role). The END-user's authorization context (tenantId, roles) travels in the
 * request body — mirroring the Phase 09 confidential-data pattern — because the
 * document access decision is about the end-user, not the service token.
 *
 * Phase 13: POST /api/v1/rag/authorize
 * Phase 14: POST /api/v1/rag/validate-context
 * Phase 15: POST /api/v1/rag/validate-grounding
 */
exports.ragRouter = (0, express_1.Router)();
exports.ragRouter.post('/rag/authorize', auth_middleware_1.authMiddleware, (0, rbac_middleware_1.requireRoles)(rbac_middleware_1.ROLES.USER), (req, res) => {
    const body = (req.body ?? {});
    const missing = [];
    if (!body.user || typeof body.user !== 'object')
        missing.push('user');
    if (!body.document || typeof body.document !== 'object')
        missing.push('document');
    if (missing.length > 0) {
        res.status(400).json({ requestId: req.requestId, error: 'INVALID_REQUEST', fields: missing });
        return;
    }
    const user = body.user;
    const document = body.document;
    // documentId + tenantId are the minimum required document metadata (§12).
    const docFields = [];
    if (typeof document.documentId !== 'string')
        docFields.push('document.documentId');
    if (typeof document.tenantId !== 'string')
        docFields.push('document.tenantId');
    if (docFields.length > 0) {
        res.status(400).json({ requestId: req.requestId, error: 'INVALID_REQUEST', fields: docFields });
        return;
    }
    const result = (0, rag_access_service_1.authorizeRagDocument)(user, document);
    res.status(200).json({ requestId: req.requestId, ...result });
});
exports.ragRouter.post('/rag/validate-context', auth_middleware_1.authMiddleware, (0, rbac_middleware_1.requireRoles)(rbac_middleware_1.ROLES.USER), (req, res) => {
    const body = (req.body ?? {});
    if (!Array.isArray(body.chunks)) {
        res.status(400).json({ requestId: req.requestId, error: 'INVALID_REQUEST', fields: ['chunks'] });
        return;
    }
    const chunks = body.chunks;
    const subject = req.auth?.subject || 'rag';
    const result = (0, retrieved_context_service_1.validateRetrievedContext)(chunks, subject);
    res.status(200).json({ requestId: req.requestId, ...result });
});
exports.ragRouter.post('/rag/validate-grounding', auth_middleware_1.authMiddleware, (0, rbac_middleware_1.requireRoles)(rbac_middleware_1.ROLES.USER), (req, res) => {
    const body = (req.body ?? {});
    const missing = [];
    if (typeof body.response !== 'string')
        missing.push('response');
    if (!Array.isArray(body.sources))
        missing.push('sources');
    if (missing.length > 0) {
        res.status(400).json({ requestId: req.requestId, error: 'INVALID_REQUEST', fields: missing });
        return;
    }
    const result = (0, groundedness_service_1.validateGrounding)(body);
    res.status(200).json({ requestId: req.requestId, ...result });
});
//# sourceMappingURL=rag.routes.js.map