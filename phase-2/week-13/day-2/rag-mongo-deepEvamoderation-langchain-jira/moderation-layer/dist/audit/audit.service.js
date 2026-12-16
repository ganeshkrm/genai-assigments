"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.summarizeFindings = summarizeFindings;
exports.recordAudit = recordAudit;
exports.emitAudit = emitAudit;
const logger_1 = require("../utils/logger");
/**
 * Reduce arbitrary finding-like objects to the SAFE audit fields. Any raw value
 * (matched text, secret, etc.) is dropped — only control/category/ruleId are
 * kept, satisfying "Audit event contains rule IDs but not raw secret".
 */
function summarizeFindings(findings) {
    if (!Array.isArray(findings))
        return [];
    return findings.map((f) => {
        const o = (f ?? {});
        return {
            control: typeof o.control === 'string' ? o.control : 'UNKNOWN',
            category: typeof o.category === 'string' ? o.category : 'UNSPECIFIED',
            ruleId: typeof o.ruleId === 'string' ? o.ruleId : null,
        };
    });
}
/** Record decision / findings / reviewId for the audit middleware to emit. */
function recordAudit(res, data) {
    const existing = res.locals.audit ?? {};
    res.locals.audit = { ...existing, ...data };
}
/** Emit one structured audit event (safe by construction). */
function emitAudit(event) {
    // The event carries only safe fields; the logger's redaction list is a second
    // line of defense for anything logged elsewhere.
    logger_1.logger.info({ audit: event }, 'audit');
}
//# sourceMappingURL=audit.service.js.map