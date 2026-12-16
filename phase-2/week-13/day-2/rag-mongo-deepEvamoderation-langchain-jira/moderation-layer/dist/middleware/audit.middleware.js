"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.auditMiddleware = auditMiddleware;
const config_loader_1 = require("../utils/config-loader");
const audit_service_1 = require("../audit/audit.service");
/**
 * Audit middleware (Phase 20, architecture §Phase 20).
 *
 * Emits exactly one structured audit event per API request, on response finish,
 * so logs maintain request correlation. It records the architecture's safe field
 * set only: requestId, timestamp, subject, application id, policy version, final
 * decision, finding categories + rule ids, processing time, HTTP status, and the
 * review id when escalated. A handler supplies the decision/findings/reviewId by
 * calling recordAudit(res, ...); everything else is read from trusted context.
 *
 * Mounted BEFORE the routes: the 'finish' listener runs after the handler, so
 * req.auth and res.locals.audit are populated by the time the event is built.
 */
function auditMiddleware(req, res, next) {
    const start = process.hrtime.bigint();
    res.on('finish', () => {
        const elapsedMs = Number(process.hrtime.bigint() - start) / 1e6;
        const stash = res.locals.audit ?? {};
        (0, audit_service_1.emitAudit)({
            requestId: req.requestId,
            timestamp: new Date().toISOString(),
            subjectId: req.auth?.subject ?? null,
            applicationId: req.auth?.applicationId ?? null,
            policyVersion: (0, config_loader_1.loadConfig)().policyVersion,
            decision: stash.decision ?? null,
            findings: stash.findings ?? [],
            processingTimeMs: Math.round(elapsedMs * 1000) / 1000,
            httpStatus: res.statusCode,
            reviewId: stash.reviewId ?? null,
        });
    });
    next();
}
//# sourceMappingURL=audit.middleware.js.map