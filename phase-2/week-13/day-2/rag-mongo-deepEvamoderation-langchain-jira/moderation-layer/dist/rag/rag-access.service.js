"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.initRagPolicy = initRagPolicy;
exports.resetRagPolicyCache = resetRagPolicyCache;
exports.authorizeRagDocument = authorizeRagDocument;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const js_yaml_1 = __importDefault(require("js-yaml"));
const logger_1 = require("../utils/logger");
let cached = null;
function policyPath() {
    const dir = path_1.default.resolve(process.env.CONFIG_DIR || './config');
    return path_1.default.join(dir, process.env.RAG_POLICY_FILE || 'rag-policy.yaml');
}
function initRagPolicy(force = false) {
    if (cached && !force)
        return cached;
    const file = policyPath();
    const doc = js_yaml_1.default.load(fs_1.default.readFileSync(file, 'utf8'));
    if (!doc || typeof doc !== 'object')
        throw new Error(`rag-policy: invalid file ${file}`);
    if (typeof doc.version !== 'string')
        throw new Error('rag-policy: missing version');
    if (!Array.isArray(doc.allowedStatuses) || doc.allowedStatuses.length === 0)
        throw new Error('rag-policy: allowedStatuses must be a non-empty array');
    const rc = doc.retrievedContext || {};
    cached = {
        version: doc.version,
        allowedStatuses: doc.allowedStatuses.map((s) => String(s).toUpperCase()),
        roleRequiredClassifications: Array.isArray(doc.roleRequiredClassifications)
            ? doc.roleRequiredClassifications.map((s) => String(s).toUpperCase())
            : [],
        denyAction: (typeof doc.denyAction === 'string' ? doc.denyAction : 'BLOCK'),
        allowAction: (typeof doc.allowAction === 'string' ? doc.allowAction : 'ALLOW'),
        retrievedContext: {
            maxTotalChars: typeof rc.maxTotalChars === 'number' ? rc.maxTotalChars : 20000,
            maxChunkChars: typeof rc.maxChunkChars === 'number' ? rc.maxChunkChars : 8000,
            allowedChunkStatuses: Array.isArray(rc.allowedChunkStatuses)
                ? rc.allowedChunkStatuses.map((s) => String(s).toUpperCase())
                : ['ACTIVE'],
            blockRequestOnInjection: rc.blockRequestOnInjection !== false,
        },
        grounding: parseGroundingPolicy(doc.grounding || {}),
    };
    logger_1.logger.info({ allowedStatuses: cached.allowedStatuses }, 'RAG access policy loaded');
    return cached;
}
function resetRagPolicyCache() {
    cached = null;
}
function parseGroundingPolicy(g) {
    const action = (v, dflt) => typeof v === 'string' ? v : dflt;
    // Validate the citation pattern compiles at startup (fail closed, §16).
    const citationPattern = typeof g.citationPattern === 'string' ? g.citationPattern : '\\[([A-Za-z0-9_-]+)\\]';
    try {
        // eslint-disable-next-line no-new
        new RegExp(citationPattern, 'g');
    }
    catch (err) {
        throw new Error(`rag-policy grounding.citationPattern invalid: ${err.message}`);
    }
    return {
        citationPattern,
        supportThreshold: typeof g.supportThreshold === 'number' ? g.supportThreshold : 0.5,
        unknownCitationAction: action(g.unknownCitationAction, 'BLOCK'),
        rejectedCitationAction: action(g.rejectedCitationAction, 'BLOCK'),
        unsupportedAction: action(g.unsupportedAction, 'WARN'),
        noEvidenceAction: action(g.noEvidenceAction, 'WARN'),
        highRiskNoEvidenceAction: action(g.highRiskNoEvidenceAction, 'SAFE_RESPONSE'),
        providerFailMode: action(g.providerFailMode, 'SAFE_RESPONSE'),
    };
}
/**
 * Authorize a single document for a user. Deterministic, fail-closed.
 */
function authorizeRagDocument(user, document) {
    const policy = initRagPolicy();
    const reasons = [];
    const documentId = typeof document.documentId === 'string' ? document.documentId : null;
    const userRoles = Array.isArray(user.roles)
        ? user.roles.filter((r) => typeof r === 'string')
        : [];
    const docRoles = Array.isArray(document.allowedRoles)
        ? document.allowedRoles.filter((r) => typeof r === 'string')
        : [];
    const classification = typeof document.classification === 'string' ? document.classification.toUpperCase() : null;
    // 1) Status — only allowed statuses may be retrieved (fail closed if missing).
    const status = typeof document.status === 'string' ? document.status.toUpperCase() : null;
    if (!status || !policy.allowedStatuses.includes(status)) {
        reasons.push('DOCUMENT_INACTIVE');
    }
    // 2) Tenant isolation — must match exactly (fail closed if either missing).
    if (!user.tenantId || !document.tenantId || user.tenantId !== document.tenantId) {
        reasons.push('TENANT_MISMATCH');
    }
    // 3) Role allow-list.
    if (docRoles.length > 0) {
        const hasRole = docRoles.some((r) => userRoles.includes(r));
        if (!hasRole)
            reasons.push('ROLE_NOT_ALLOWED');
    }
    else if (classification && policy.roleRequiredClassifications.includes(classification)) {
        // A confidential/restricted document with no allowedRoles list: we cannot
        // verify authorization, so deny (fail closed).
        reasons.push('MISSING_ALLOWED_ROLES');
    }
    const authorized = reasons.length === 0;
    return {
        authorized,
        recommendedAction: authorized ? policy.allowAction : policy.denyAction,
        documentId,
        reasons,
    };
}
//# sourceMappingURL=rag-access.service.js.map