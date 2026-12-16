import { DecisionAction } from '../types/findings';
import { ACTION_PRIORITY, highestAction } from './severity';
import { loadConfig } from '../utils/config-loader';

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

export const VALID_ACTIONS: DecisionAction[] = [
  'ALLOW',
  'WARN',
  'MASK',
  'SAFE_RESPONSE',
  'ESCALATE',
  'BLOCK',
];

export interface DecisionFinding {
  control?: string;
  recommendedAction?: DecisionAction;
}

export interface DecisionResult {
  decision: DecisionAction;
  policyVersion: string | null;
  /** Controls whose recommendedAction equals the winning decision (safe metadata). */
  decidedBy: string[];
}

export class InvalidFindingError extends Error {
  constructor(public readonly index: number, public readonly reason: string) {
    super(`finding[${index}]: ${reason}`);
    this.name = 'InvalidFindingError';
  }
}

/**
 * Combine findings into a single decision.
 * @throws InvalidFindingError if any finding carries an invalid action
 *         (fail closed — we never silently drop an unrecognised control action).
 */
export function combineDecision(findings: DecisionFinding[]): DecisionResult {
  const actions: DecisionAction[] = [];
  findings.forEach((f, i) => {
    const a = f.recommendedAction;
    if (typeof a !== 'string' || !VALID_ACTIONS.includes(a)) {
      throw new InvalidFindingError(i, `invalid recommendedAction "${String(a)}"`);
    }
    actions.push(a);
  });

  const decision = highestAction(actions);
  const decidedBy = findings
    .filter((f) => f.recommendedAction === decision)
    .map((f) => (typeof f.control === 'string' ? f.control : 'UNKNOWN'));

  return {
    decision,
    policyVersion: loadConfig().policyVersion,
    decidedBy,
  };
}

/** Exposed for callers that want the numeric precedence of a decision. */
export function actionPriority(action: DecisionAction): number {
  return ACTION_PRIORITY[action];
}
