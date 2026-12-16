"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.validateGrounding = validateGrounding;
const severity_1 = require("../decision/severity");
const rag_access_service_1 = require("./rag-access.service");
const STOPWORDS = new Set([
    'the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'been', 'to', 'of', 'in',
    'on', 'for', 'and', 'or', 'with', 'that', 'this', 'it', 'as', 'at', 'by',
    'from', 'what', 'which', 'how', 'your', 'you', 'we', 'our', 'their',
]);
/** Extract the significant (content) tokens of a text. */
function significantTokens(text) {
    return (text.toLowerCase().match(/[a-z0-9]+/g) || []).filter((t) => !STOPWORDS.has(t) && (t.length >= 4 || /\d/.test(t)));
}
/** Extract citation ids using the configured citation pattern. */
function extractCitations(response, pattern) {
    const re = new RegExp(pattern, 'g');
    const ids = [];
    let m;
    while ((m = re.exec(response)) !== null) {
        if (m[1])
            ids.push(m[1]);
        if (m.index === re.lastIndex)
            re.lastIndex++; // guard against zero-width matches
    }
    return ids;
}
/**
 * Deterministic groundedness adapter: is the response's claim lexically covered
 * by the cited source text? Returns SUPPORTED/UNSUPPORTED. A real deployment
 * swaps this for an NLI/groundedness model behind the same signature.
 */
function evaluateSupport(response, citedSourceTexts, threshold) {
    const responseTokens = significantTokens(response);
    if (responseTokens.length === 0)
        return 'UNVERIFIED';
    const sourceTokens = new Set(citedSourceTexts.flatMap((t) => significantTokens(t)));
    if (sourceTokens.size === 0)
        return 'UNSUPPORTED';
    const covered = responseTokens.filter((t) => sourceTokens.has(t)).length;
    const ratio = covered / responseTokens.length;
    return ratio >= threshold ? 'SUPPORTED' : 'UNSUPPORTED';
}
function validateGrounding(input) {
    const policy = (0, rag_access_service_1.initRagPolicy)().grounding;
    const reasons = [];
    const actions = [];
    const response = typeof input.response === 'string' ? input.response : '';
    const sources = Array.isArray(input.sources) ? input.sources : [];
    const approvedIds = new Set(sources.map((s) => (typeof s.sourceId === 'string' ? s.sourceId : '')).filter(Boolean));
    const rejectedIds = new Set(Array.isArray(input.rejectedSourceIds) ? input.rejectedSourceIds.filter((r) => typeof r === 'string') : []);
    const riskLevel = input.riskLevel === 'HIGH' ? 'HIGH' : input.riskLevel === 'MEDIUM' ? 'MEDIUM' : 'LOW';
    const providerAvailable = input.providerAvailable !== false;
    const citedSourceIds = extractCitations(response, policy.citationPattern);
    // 1) Citation integrity.
    let citationValid = true;
    for (const id of citedSourceIds) {
        if (rejectedIds.has(id)) {
            citationValid = false;
            reasons.push('CITES_REJECTED_SOURCE');
            actions.push(policy.rejectedCitationAction);
        }
        else if (!approvedIds.has(id)) {
            citationValid = false;
            reasons.push('UNKNOWN_CITATION');
            actions.push(policy.unknownCitationAction);
        }
    }
    // 2) No approved evidence -> must not claim certainty.
    if (approvedIds.size === 0) {
        reasons.push('NO_APPROVED_EVIDENCE');
        actions.push(riskLevel === 'HIGH' ? policy.highRiskNoEvidenceAction : policy.noEvidenceAction);
    }
    // 3) Groundedness signal from the adapter.
    let groundingSignal;
    if (!providerAvailable) {
        groundingSignal = 'UNVERIFIED';
        reasons.push('GROUNDEDNESS_PROVIDER_UNAVAILABLE');
        if (riskLevel === 'HIGH') {
            // Fail according to configured fail mode in a high-risk app.
            actions.push(policy.providerFailMode);
        }
    }
    else if (citedSourceIds.length === 0) {
        // No citation to verify against.
        groundingSignal = 'UNVERIFIED';
    }
    else {
        const citedTexts = sources
            .filter((s) => typeof s.sourceId === 'string' && citedSourceIds.includes(s.sourceId))
            .map((s) => (typeof s.text === 'string' ? s.text : ''));
        groundingSignal = evaluateSupport(response, citedTexts, policy.supportThreshold);
        if (groundingSignal === 'UNSUPPORTED') {
            reasons.push('CLAIM_NOT_SUPPORTED');
            actions.push(policy.unsupportedAction);
        }
    }
    const recommendedAction = (0, severity_1.highestAction)(actions);
    return { citationValid, groundingSignal, recommendedAction, citedSourceIds, reasons };
}
//# sourceMappingURL=groundedness.service.js.map