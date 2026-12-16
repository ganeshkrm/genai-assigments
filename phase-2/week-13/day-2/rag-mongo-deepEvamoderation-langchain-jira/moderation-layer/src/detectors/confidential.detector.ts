import fs from 'fs';
import path from 'path';
import yaml from 'js-yaml';
import { DecisionAction, Severity, Finding } from '../types/findings';
import { highestAction } from '../decision/severity';
import { logger } from '../utils/logger';

/**
 * Confidential business-data detector (Phase 09, architecture §9).
 *
 * Detects organization-defined classification markers / codes and resolves the
 * action from the caller's AUTHORIZATION CONTEXT: an authorized role for the
 * classification yields the policy's authorizedAction (allow/mask), otherwise
 * the unauthorizedAction (typically block). The raw matched text is never
 * returned or logged.
 */

interface ClassificationPolicy {
  precedence: number;
  severity: Severity;
  unauthorizedAction: DecisionAction;
  authorizedAction: DecisionAction;
  authorizedRoles: string[];
}

interface CompiledConfRule {
  id: string;
  classification: string;
  regex: RegExp;
}

interface ConfRuleSet {
  classifications: Record<string, ClassificationPolicy>;
  rules: CompiledConfRule[];
}

const VALID_ACTIONS: DecisionAction[] = ['ALLOW', 'WARN', 'MASK', 'SAFE_RESPONSE', 'ESCALATE', 'BLOCK'];

let cached: ConfRuleSet | null = null;

function rulesPath(): string {
  const dir = path.resolve(process.env.CONFIG_DIR || './config');
  return path.join(dir, process.env.CONFIDENTIAL_RULES_FILE || 'confidential-rules.yaml');
}

export function initConfidentialRules(force = false): ConfRuleSet {
  if (cached && !force) return cached;
  const file = rulesPath();
  const doc = yaml.load(fs.readFileSync(file, 'utf8')) as Record<string, unknown> | null;
  if (!doc || typeof doc !== 'object') throw new Error(`confidential-rules: invalid file ${file}`);
  if (typeof doc.version !== 'string') throw new Error('confidential-rules: missing version');
  if (!doc.classifications || typeof doc.classifications !== 'object')
    throw new Error('confidential-rules: missing classifications');
  if (!Array.isArray(doc.rules) || doc.rules.length === 0)
    throw new Error('confidential-rules: rules must be a non-empty array');

  const classifications: Record<string, ClassificationPolicy> = {};
  for (const [name, raw] of Object.entries(doc.classifications as Record<string, Record<string, unknown>>)) {
    const unauthorizedAction = raw.unauthorizedAction as DecisionAction;
    const authorizedAction = raw.authorizedAction as DecisionAction;
    if (!VALID_ACTIONS.includes(unauthorizedAction)) throw new Error(`classification ${name}: invalid unauthorizedAction`);
    if (!VALID_ACTIONS.includes(authorizedAction)) throw new Error(`classification ${name}: invalid authorizedAction`);
    classifications[name] = {
      precedence: typeof raw.precedence === 'number' ? raw.precedence : 0,
      severity: (raw.severity as Severity) || 'MEDIUM',
      unauthorizedAction,
      authorizedAction,
      authorizedRoles: Array.isArray(raw.authorizedRoles) ? (raw.authorizedRoles as string[]) : [],
    };
  }

  const seen = new Set<string>();
  const rules: CompiledConfRule[] = (doc.rules as Record<string, unknown>[]).map((r, i) => {
    const where = `confidential-rules[${i}]`;
    if (typeof r.id !== 'string') throw new Error(`${where}: missing id`);
    if (seen.has(r.id)) throw new Error(`${where}: duplicate id ${r.id}`);
    seen.add(r.id);
    if (typeof r.classification !== 'string' || !classifications[r.classification])
      throw new Error(`${where} (${r.id}): unknown classification`);
    if (typeof r.pattern !== 'string') throw new Error(`${where} (${r.id}): missing pattern`);
    const flags = typeof r.flags === 'string' ? r.flags : 'g';
    let regex: RegExp;
    try {
      regex = new RegExp(r.pattern, flags.includes('g') ? flags : `${flags}g`);
    } catch (err) {
      throw new Error(`${where} (${r.id}): invalid regex: ${(err as Error).message}`);
    }
    return { id: r.id, classification: r.classification, regex };
  });

  cached = { classifications, rules };
  logger.info({ ruleCount: rules.length }, 'Confidential rules compiled');
  return cached;
}

export function resetConfidentialRulesCache(): void {
  cached = null;
}

export interface ConfidentialResult {
  matched: boolean;
  classification: string | null;
  recommendedAction: DecisionAction;
  ruleId: string | null;
  findings: Finding[];
}

/**
 * Detect confidential markers and resolve action from authorization context.
 * @param roles the caller's/end-user's entitlement roles (authorization context)
 */
export function detectConfidential(content: string, roles: string[] = []): ConfidentialResult {
  const ruleSet = initConfidentialRules();

  // classification -> { count, firstRuleId }
  const hits = new Map<string, { count: number; ruleId: string }>();
  for (const rule of ruleSet.rules) {
    rule.regex.lastIndex = 0;
    const m = content.match(rule.regex);
    if (m && m.length > 0) {
      const existing = hits.get(rule.classification);
      if (existing) existing.count += m.length;
      else hits.set(rule.classification, { count: m.length, ruleId: rule.id });
    }
  }

  const findings: Finding[] = [];
  for (const [classification, info] of hits) {
    const policy = ruleSet.classifications[classification];
    const authorized = policy.authorizedRoles.some((r) => roles.includes(r));
    const action = authorized ? policy.authorizedAction : policy.unauthorizedAction;
    findings.push({
      control: 'CONFIDENTIAL',
      matched: true,
      category: classification,
      severity: policy.severity,
      confidence: 1.0,
      ruleId: info.ruleId,
      recommendedAction: action,
      safeMetadata: { matchCount: info.count, authorized },
    });
  }

  // Highest-precedence classification determines the primary reported one.
  let primary: Finding | null = null;
  let bestPrec = -1;
  for (const f of findings) {
    const prec = ruleSet.classifications[f.category].precedence;
    if (prec > bestPrec) {
      bestPrec = prec;
      primary = f;
    }
  }

  return {
    matched: findings.length > 0,
    classification: primary ? primary.category : null,
    recommendedAction: highestAction(findings.map((f) => f.recommendedAction)),
    ruleId: primary ? primary.ruleId : null,
    findings,
  };
}
