import fs from 'fs';
import path from 'path';
import yaml from 'js-yaml';
import { Finding, DecisionAction, Severity } from '../types/findings';
import { logger } from '../utils/logger';

/**
 * Secret detector (Phase 04).
 *
 * Architecture requirements:
 *  - Detect secrets via exact signatures, prefixes, assignment patterns, keywords.
 *  - Never return or log the detected secret value (principle #7, §6.2).
 *  - Externalized rules (secret-rules.yaml, principle #5).
 *  - Regex security (§16): compile at startup, reject invalid rule config,
 *    bound input length, linear patterns only. "Do not silently skip a broken
 *    security rule."
 */

interface RawRule {
  id?: unknown;
  category?: unknown;
  severity?: unknown;
  action?: unknown;
  description?: unknown;
  pattern?: unknown;
  flags?: unknown;
}

interface CompiledRule {
  id: string;
  category: string;
  severity: Severity;
  action: DecisionAction;
  description: string;
  regex: RegExp;
}

interface SecretRuleSet {
  version: string;
  maxScanLength: number;
  rules: CompiledRule[];
}

const VALID_ACTIONS: DecisionAction[] = [
  'ALLOW',
  'WARN',
  'MASK',
  'SAFE_RESPONSE',
  'ESCALATE',
  'BLOCK',
];
const VALID_SEVERITIES: Severity[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

let cached: SecretRuleSet | null = null;

function rulesFilePath(): string {
  const dir = path.resolve(process.env.CONFIG_DIR || './config');
  return path.join(dir, process.env.SECRET_RULES_FILE || 'secret-rules.yaml');
}

/**
 * Load + compile + validate secret rules. Throws on any invalid configuration
 * (§16). Call at startup to fail closed before serving traffic.
 */
export function initSecretRules(force = false): SecretRuleSet {
  if (cached && !force) return cached;

  const file = rulesFilePath();
  const raw = fs.readFileSync(file, 'utf8');
  const doc = yaml.load(raw) as Record<string, unknown> | null;

  if (!doc || typeof doc !== 'object') {
    throw new Error(`secret-rules: file did not parse to an object (${file})`);
  }
  if (typeof doc.version !== 'string') {
    throw new Error('secret-rules: missing string "version"');
  }
  if (!Array.isArray(doc.rules) || doc.rules.length === 0) {
    throw new Error('secret-rules: "rules" must be a non-empty array');
  }

  const settings = (doc.settings as Record<string, unknown>) || {};
  const maxScanLength =
    typeof settings.maxScanLength === 'number' && settings.maxScanLength > 0
      ? settings.maxScanLength
      : 100000;

  const seenIds = new Set<string>();
  const compiled: CompiledRule[] = (doc.rules as RawRule[]).map((r, i) => {
    const where = `secret-rules rule[${i}]`;
    if (typeof r.id !== 'string' || r.id.trim() === '')
      throw new Error(`${where}: missing "id"`);
    if (seenIds.has(r.id)) throw new Error(`${where}: duplicate id "${r.id}"`);
    seenIds.add(r.id);
    if (typeof r.category !== 'string')
      throw new Error(`${where} (${r.id}): missing "category"`);
    if (typeof r.pattern !== 'string')
      throw new Error(`${where} (${r.id}): missing "pattern"`);
    if (!VALID_SEVERITIES.includes(r.severity as Severity))
      throw new Error(`${where} (${r.id}): invalid "severity"`);
    if (!VALID_ACTIONS.includes(r.action as DecisionAction))
      throw new Error(`${where} (${r.id}): invalid "action"`);

    const flags = typeof r.flags === 'string' ? r.flags : 'g';
    let regex: RegExp;
    try {
      regex = new RegExp(r.pattern, flags.includes('g') ? flags : `${flags}g`);
    } catch (err) {
      throw new Error(`${where} (${r.id}): invalid regex: ${(err as Error).message}`);
    }

    return {
      id: r.id,
      category: r.category,
      severity: r.severity as Severity,
      action: r.action as DecisionAction,
      description: typeof r.description === 'string' ? r.description : '',
      regex,
    };
  });

  cached = { version: doc.version, maxScanLength, rules: compiled };
  logger.info(
    { ruleCount: compiled.length, version: cached.version },
    'Secret rules compiled'
  );
  return cached;
}

export function resetSecretRulesCache(): void {
  cached = null;
}

/**
 * Scan content for secrets. Returns Findings with safeMetadata ONLY
 * (matchCount). The raw matched text is never included or returned.
 */
export function detectSecrets(content: string): Finding[] {
  const ruleSet = initSecretRules();
  const text = content.length > ruleSet.maxScanLength
    ? content.slice(0, ruleSet.maxScanLength)
    : content;

  const findings: Finding[] = [];
  for (const rule of ruleSet.rules) {
    // Reset lastIndex for global regex reuse.
    rule.regex.lastIndex = 0;
    const matches = text.match(rule.regex);
    const count = matches ? matches.length : 0;
    if (count > 0) {
      findings.push({
        control: 'SECRET',
        matched: true,
        category: rule.category,
        severity: rule.severity,
        confidence: 1.0,
        ruleId: rule.id,
        recommendedAction: rule.action,
        safeMetadata: { matchCount: count }, // NEVER the raw value
      });
    }
  }
  return findings;
}
