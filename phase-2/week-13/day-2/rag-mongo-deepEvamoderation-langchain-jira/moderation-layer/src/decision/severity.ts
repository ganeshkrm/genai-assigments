import { DecisionAction } from '../types/findings';

/**
 * Action precedence (architecture §7.1).
 * BLOCK > ESCALATE > SAFE_RESPONSE > MASK > WARN > ALLOW.
 * Used by detectors to aggregate a recommended action and by the Phase 17
 * decision engine.
 */
export const ACTION_PRIORITY: Record<DecisionAction, number> = {
  ALLOW: 0,
  WARN: 1,
  MASK: 2,
  SAFE_RESPONSE: 3,
  ESCALATE: 4,
  BLOCK: 5,
};

/** Return the highest-precedence action in the list (ALLOW if empty). */
export function highestAction(actions: DecisionAction[]): DecisionAction {
  return actions.reduce<DecisionAction>(
    (acc, a) => (ACTION_PRIORITY[a] > ACTION_PRIORITY[acc] ? a : acc),
    'ALLOW'
  );
}
