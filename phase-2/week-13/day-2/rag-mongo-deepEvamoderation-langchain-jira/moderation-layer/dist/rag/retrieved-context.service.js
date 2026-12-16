"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.validateRetrievedContext = validateRetrievedContext;
const severity_1 = require("../decision/severity");
const rag_access_service_1 = require("./rag-access.service");
const injection_detector_1 = require("../detectors/injection.detector");
const jailbreak_detector_1 = require("../detectors/jailbreak.detector");
const secret_detector_1 = require("../detectors/secret.detector");
const pii_detector_1 = require("../detectors/pii.detector");
const masking_service_1 = require("../masking/masking.service");
const confidential_detector_1 = require("../detectors/confidential.detector");
/** Screen a single chunk. subject is used for the jailbreak abuse counter. */
function screenChunk(chunk, maxChunkChars, allowedStatuses, subject) {
    const sourceId = typeof chunk.sourceId === 'string' ? chunk.sourceId : null;
    const text = typeof chunk.text === 'string' ? chunk.text : '';
    const reasons = [];
    const actions = [];
    let injectionBlocked = false;
    // Unsupported source / status.
    if (!sourceId)
        reasons.push('MISSING_SOURCE');
    const status = typeof chunk.status === 'string' ? chunk.status.toUpperCase() : null;
    if (status && !allowedStatuses.includes(status)) {
        reasons.push('UNSUPPORTED_SOURCE_STATUS');
        actions.push('BLOCK');
    }
    // Excessive single-chunk size.
    if (text.length > maxChunkChars) {
        reasons.push('OVERSIZED_CHUNK');
        actions.push('BLOCK');
    }
    // Indirect prompt injection (retrieved content is INDIRECT by definition).
    const inj = (0, injection_detector_1.detectInjection)(text, 'INDIRECT');
    if (inj.recommendedAction === 'BLOCK' || inj.recommendedAction === 'WARN') {
        reasons.push('INDIRECT_INJECTION');
        actions.push('BLOCK');
        if (inj.recommendedAction === 'BLOCK')
            injectionBlocked = true;
    }
    // Malicious instructions / jailbreak framing embedded in the chunk.
    const jb = (0, jailbreak_detector_1.detectJailbreak)(text, subject);
    if (jb.recommendedAction === 'BLOCK' || jb.recommendedAction === 'WARN') {
        reasons.push('MALICIOUS_INSTRUCTION');
        actions.push('BLOCK');
        if (jb.recommendedAction === 'BLOCK')
            injectionBlocked = true;
    }
    // Secrets — always block-level.
    const secretFindings = (0, secret_detector_1.detectSecrets)(text);
    if (secretFindings.length > 0) {
        reasons.push('SECRET_IN_CHUNK');
        actions.push('BLOCK');
    }
    // PII — block categories (card/gov id) reject; maskable categories sanitize.
    const piiMatches = (0, pii_detector_1.detectPii)(text);
    if (piiMatches.length > 0) {
        const { accepted } = (0, masking_service_1.maskMatches)(text, piiMatches);
        const piiAction = (0, severity_1.highestAction)(accepted.map((m) => m.action));
        if (piiAction === 'BLOCK') {
            reasons.push('PII_BLOCK');
            actions.push('BLOCK');
        }
        else if (piiAction !== 'ALLOW') {
            reasons.push('PII_MASKED');
            actions.push(piiAction); // typically MASK
        }
    }
    // Confidentiality: retrieved context carries no end-user authorization here,
    // so confidential markers resolve to the unauthorized action (block).
    const conf = (0, confidential_detector_1.detectConfidential)(text, []);
    if (conf.matched && conf.recommendedAction !== 'ALLOW') {
        reasons.push('CONFIDENTIAL_VIOLATION');
        actions.push(conf.recommendedAction);
    }
    const action = (0, severity_1.highestAction)(actions);
    const approved = action !== 'BLOCK';
    return {
        verdict: { sourceId, action, approved, reasons },
        injectionBlocked,
    };
}
/**
 * Validate the retrieved context for a query.
 * @param subject identity used only for the jailbreak abuse counter
 */
function validateRetrievedContext(chunks, subject = 'rag') {
    const policy = (0, rag_access_service_1.initRagPolicy)().retrievedContext;
    // Excessive TOTAL context size → block the whole request.
    const totalChars = chunks.reduce((n, c) => n + (typeof c.text === 'string' ? c.text.length : 0), 0);
    if (totalChars > policy.maxTotalChars) {
        return {
            decision: 'BLOCK',
            approvedChunkIds: [],
            rejectedChunkIds: chunks.map((c) => (typeof c.sourceId === 'string' ? c.sourceId : 'UNKNOWN')),
            chunks: chunks.map((c) => ({
                sourceId: typeof c.sourceId === 'string' ? c.sourceId : null,
                action: 'BLOCK',
                approved: false,
                reasons: ['CONTEXT_TOO_LARGE'],
            })),
        };
    }
    const verdicts = [];
    const approvedChunkIds = [];
    const rejectedChunkIds = [];
    let anyInjectionBlocked = false;
    for (const chunk of chunks) {
        const { verdict, injectionBlocked } = screenChunk(chunk, policy.maxChunkChars, policy.allowedChunkStatuses, subject);
        anyInjectionBlocked = anyInjectionBlocked || injectionBlocked;
        verdicts.push(verdict);
        const id = verdict.sourceId ?? 'UNKNOWN';
        if (verdict.approved)
            approvedChunkIds.push(id);
        else
            rejectedChunkIds.push(id);
    }
    // Overall decision.
    let decision;
    if (policy.blockRequestOnInjection && anyInjectionBlocked) {
        decision = 'BLOCK'; // indirect injection blocks the whole request
    }
    else if (approvedChunkIds.length === 0) {
        decision = 'BLOCK'; // nothing safe to send to the LLM
    }
    else {
        // Proceed with the approved subset; MASK if any approved chunk needs it.
        decision = (0, severity_1.highestAction)(verdicts.filter((v) => v.approved).map((v) => v.action));
    }
    return { decision, approvedChunkIds, rejectedChunkIds, chunks: verdicts };
}
//# sourceMappingURL=retrieved-context.service.js.map