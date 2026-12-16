"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.InvalidFindingError = exports.VALID_ACTIONS = void 0;
exports.combineDecision = combineDecision;
exports.actionPriority = actionPriority;
const severity_1 = require("./severity");
const config_loader_1 = require("../utils/config-loader");
/**
 * Combined decision engine (Phase 17, architecture §7 / §Phase 17).
 *
 * Collapses every detector/validator finding into ONE predictable outcome using
 * the fixed action precedence (§7.1):
 *   BLOCK > ESCALATE > SAFE_RESPONSE > MASK > WARN > ALLOW.
 *
 * Deterministic by construction: the same set of findings under the same policy
 * version always yields the same decision (Phase 17 done criteria).
 */
exports.VALID_ACTIONS = [
    'ALLOW',
    'WARN',
    'MASK',
    'SAFE_RESPONSE',
    'ESCALATE',
    'BLOCK',
];
class InvalidFindingError extends Error {
    constructor(index, reason) {
        super(`finding[${index}]: ${reason}`);
        this.index = index;
        this.reason = reason;
        this.name = 'InvalidFindingError';
    }
}
exports.InvalidFindingError = InvalidFindingError;
/**
 * Combine findings into a single decision.
 * @throws InvalidFindingError if any finding carries an invalid action
 *         (fail closed — we never silently drop an unrecognised control action).
 */
function combineDecision(findings) {
    const actions = [];
    findings.forEach((f, i) => {
        const a = f.recommendedAction;
        if (typeof a !== 'string' || !exports.VALID_ACTIONS.includes(a)) {
            throw new InvalidFindingError(i, `invalid recommendedAction "${String(a)}"`);
        }
        actions.push(a);
    });
    const decision = (0, severity_1.highestAction)(actions);
    const decidedBy = findings
        .filter((f) => f.recommendedAction === decision)
        .map((f) => (typeof f.control === 'string' ? f.control : 'UNKNOWN'));
    return {
        decision,
        policyVersion: (0, config_loader_1.loadConfig)().policyVersion,
        decidedBy,
    };
}
/** Exposed for callers that want the numeric precedence of a decision. */
function actionPriority(action) {
    return severity_1.ACTION_PRIORITY[action];
}
//# sourceMappingURL=decision-engine.js.map