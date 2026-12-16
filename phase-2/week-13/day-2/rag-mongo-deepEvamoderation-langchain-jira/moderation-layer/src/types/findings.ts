/**
 * Common internal finding + decision types (architecture §6.2, §7).
 * Every detector returns a Finding using this shape. Raw matched values are
 * NEVER placed in safeMetadata (architecture §6.2, principle #7).
 */

export type DecisionAction =
  | 'ALLOW'
  | 'WARN'
  | 'MASK'
  | 'SAFE_RESPONSE'
  | 'ESCALATE'
  | 'BLOCK';

export type Severity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export interface Finding {
  /** Control family, e.g. "SECRET", "PII", "INJECTION". */
  control: string;
  matched: boolean;
  category: string;
  severity: Severity;
  /** 0..1 confidence. Deterministic regex matches use 1.0. */
  confidence: number;
  ruleId: string;
  recommendedAction: DecisionAction;
  /** Safe, non-sensitive metadata only (e.g. matchCount). Never raw values. */
  safeMetadata?: Record<string, unknown>;
}
