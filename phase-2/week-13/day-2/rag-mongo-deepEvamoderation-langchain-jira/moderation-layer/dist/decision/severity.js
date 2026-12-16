"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ACTION_PRIORITY = void 0;
exports.highestAction = highestAction;
/**
 * Action precedence (architecture §7.1).
 * BLOCK > ESCALATE > SAFE_RESPONSE > MASK > WARN > ALLOW.
 * Used by detectors to aggregate a recommended action and by the Phase 17
 * decision engine.
 */
exports.ACTION_PRIORITY = {
    ALLOW: 0,
    WARN: 1,
    MASK: 2,
    SAFE_RESPONSE: 3,
    ESCALATE: 4,
    BLOCK: 5,
};
/** Return the highest-precedence action in the list (ALLOW if empty). */
function highestAction(actions) {
    return actions.reduce((acc, a) => (exports.ACTION_PRIORITY[a] > exports.ACTION_PRIORITY[acc] ? a : acc), 'ALLOW');
}
//# sourceMappingURL=severity.js.map