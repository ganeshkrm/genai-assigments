"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.moderate = moderate;
const normalizer_1 = require("../normalization/normalizer");
const injection_detector_1 = require("../detectors/injection.detector");
const jailbreak_detector_1 = require("../detectors/jailbreak.detector");
const secret_detector_1 = require("../detectors/secret.detector");
const pii_detector_1 = require("../detectors/pii.detector");
const masking_service_1 = require("../masking/masking.service");
const confidential_detector_1 = require("../detectors/confidential.detector");
const severity_1 = require("../decision/severity");
const audit_service_1 = require("../audit/audit.service");
/**
 * Moderation controller — the production FRONT DOOR (architecture §5.1, §28.1).
 *
 * The request is NORMALIZED (§11) and then screened by the full input pipeline:
 *   injection + jailbreak + secrets + PII + confidential business data.
 * The findings are collapsed into ONE decision with the fixed action precedence
 * (§7.1), so the calling application gets a single ALLOW/WARN/MASK/SAFE_RESPONSE/
 * ESCALATE/BLOCK verdict. On MASK, a sanitized copy of the prompt is returned so
 * the application can forward ONLY `sanitizedContent` (§28.2). Raw content, raw
 * secrets and raw PII are never echoed back.
 */
function moderate(req, res) {
    const body = (req.body ?? {});
    const content = typeof body.content === 'string' ? body.content : '';
    const locale = typeof body.metadata?.locale === 'string' ? body.metadata.locale : null;
    // 1) Normalize before rule evaluation (§11).
    const { normalizedContent, deobfuscatedContent, normalization } = (0, normalizer_1.normalizeContent)(content, locale);
    const forDetection = deobfuscatedContent ? `${normalizedContent}\n${deobfuscatedContent}` : normalizedContent;
    const subject = req.auth?.subject || 'anonymous';
    const roles = req.auth?.roles ?? [];
    // 2) Full input detector suite on the normalized content.
    const injection = (0, injection_detector_1.detectInjection)(forDetection, 'DIRECT');
    const jailbreak = (0, jailbreak_detector_1.detectJailbreak)(forDetection, subject);
    const secretFindings = (0, secret_detector_1.detectSecrets)(forDetection);
    const confidential = (0, confidential_detector_1.detectConfidential)(forDetection, roles);
    // PII is detected + masked on the normalized content so positions line up with
    // the sanitized copy the caller may forward.
    const piiMatches = (0, pii_detector_1.detectPii)(normalizedContent);
    const { sanitizedContent, replacedCount, accepted } = (0, masking_service_1.maskMatches)(normalizedContent, piiMatches);
    const piiAction = (0, severity_1.highestAction)(accepted.map((m) => m.action));
    const secretAction = (0, severity_1.highestAction)(secretFindings.map((f) => f.recommendedAction));
    // 3) Collapse to one decision (fixed precedence).
    const recommendedAction = (0, severity_1.highestAction)([
        injection.recommendedAction,
        jailbreak.recommendedAction,
        secretFindings.length > 0 ? secretAction : 'ALLOW',
        accepted.length > 0 ? piiAction : 'ALLOW',
        confidential.matched ? confidential.recommendedAction : 'ALLOW',
    ]);
    // Audit event (Phase 20): safe metadata only.
    const auditFindings = [
        ...injection.findings,
        ...secretFindings,
        ...confidential.findings,
        ...accepted.map((m) => ({
            control: 'PII',
            matched: true,
            category: m.category,
            severity: m.severity,
            confidence: 1,
            ruleId: m.ruleId,
            recommendedAction: m.action,
        })),
    ];
    (0, audit_service_1.recordAudit)(res, { decision: recommendedAction, findings: (0, audit_service_1.summarizeFindings)(auditFindings) });
    const response = {
        requestId: req.requestId,
        subject,
        roles,
        normalization,
        signals: {
            injection: {
                matched: injection.matched,
                riskScore: injection.riskScore,
                recommendedAction: injection.recommendedAction,
            },
            jailbreak: {
                matched: jailbreak.matched,
                riskScore: jailbreak.riskScore,
                abuseCount: jailbreak.abuseCount,
                escalated: jailbreak.escalated,
                recommendedAction: jailbreak.recommendedAction,
            },
            secret: {
                matched: secretFindings.length > 0,
                recommendedAction: secretFindings.length > 0 ? secretAction : 'ALLOW',
                categories: Array.from(new Set(secretFindings.map((f) => f.category))),
            },
            pii: {
                matched: accepted.length > 0,
                recommendedAction: accepted.length > 0 ? piiAction : 'ALLOW',
                categories: Array.from(new Set(accepted.map((m) => m.category))),
                maskedCount: replacedCount,
            },
            confidential: {
                matched: confidential.matched,
                classification: confidential.classification,
                recommendedAction: confidential.matched ? confidential.recommendedAction : 'ALLOW',
            },
        },
        decision: recommendedAction,
        recommendedAction,
    };
    // On a deliverable MASK outcome, return the sanitized prompt so the caller
    // forwards ONLY this (§28.2). Blocked/escalated prompts return no content.
    if (replacedCount > 0 &&
        (recommendedAction === 'ALLOW' || recommendedAction === 'WARN' || recommendedAction === 'MASK')) {
        response.sanitizedContent = sanitizedContent;
    }
    res.status(200).json(response);
}
//# sourceMappingURL=moderation.controller.js.map