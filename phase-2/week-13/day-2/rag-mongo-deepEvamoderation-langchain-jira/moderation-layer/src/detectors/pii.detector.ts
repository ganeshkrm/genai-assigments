import fs from 'fs';
import path from 'path';
import yaml from 'js-yaml';
import { DecisionAction, Severity } from '../types/findings';
import { logger } from '../utils/logger';

/**
 * PII detector (Phase 08, architecture §10).
 *
 * Responsibility is ONLY "what did I find?" (detection + positions). The
 * masking service applies replacements, and the decision engine decides the
 * outcome — kept separate per §10.1.
 *
 * Deterministic regex + validators (Luhn for payment cards) to limit false
 * positives. Rules are externalized (pii-rules.yaml) and compiled at startup.
 */

interface CompiledPiiRule {
  id: string;
  category: string;
  severity: Severity;
  action: DecisionAction;
  replacement: string;
  regex: RegExp;
  luhn: boolean;
  priority: number; // lower = higher precedence for overlap resolution
}

export interface PiiMatch {
  ruleId: string;
  category: string;
  severity: Severity;
  action: DecisionAction;
  replacement: string;
  start: number;
  end: number;
  priority: number;
}

const VALID_ACTIONS: DecisionAction[] = ['ALLOW', 'WARN', 'MASK', 'SAFE_RESPONSE', 'ESCALATE', 'BLOCK'];
const VALID_SEVERITIES: Severity[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

let cached: CompiledPiiRule[] | null = null;

function rulesPath(): string {
  const dir = path.resolve(process.env.CONFIG_DIR || './config');
  return path.join(dir, process.env.PII_RULES_FILE || 'pii-rules.yaml');
}

export function initPiiRules(force = false): CompiledPiiRule[] {
  if (cached && !force) return cached;
  const file = rulesPath();
  const doc = yaml.load(fs.readFileSync(file, 'utf8')) as Record<string, unknown> | null;
  if (!doc || typeof doc !== 'object') throw new Error(`pii-rules: invalid file ${file}`);
  if (typeof doc.version !== 'string') throw new Error('pii-rules: missing version');
  if (!Array.isArray(doc.rules) || doc.rules.length === 0) throw new Error('pii-rules: rules must be a non-empty array');

  const seen = new Set<string>();
  cached = (doc.rules as Record<string, unknown>[]).map((r, i) => {
    const where = `pii-rules[${i}]`;
    if (typeof r.id !== 'string') throw new Error(`${where}: missing id`);
    if (seen.has(r.id)) throw new Error(`${where}: duplicate id ${r.id}`);
    seen.add(r.id);
    if (typeof r.category !== 'string') throw new Error(`${where}: missing category`);
    if (typeof r.replacement !== 'string') throw new Error(`${where}: missing replacement`);
    if (typeof r.pattern !== 'string') throw new Error(`${where}: missing pattern`);
    if (!VALID_SEVERITIES.includes(r.severity as Severity)) throw new Error(`${where}: invalid severity`);
    if (!VALID_ACTIONS.includes(r.action as DecisionAction)) throw new Error(`${where}: invalid action`);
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
      replacement: r.replacement,
      regex,
      luhn: r.luhn === true,
      priority: i,
    };
  });
  logger.info({ ruleCount: cached.length }, 'PII rules compiled');
  return cached;
}

export function resetPiiRulesCache(): void {
  cached = null;
}

/** Luhn checksum for payment-card validation. */
export function luhnValid(digits: string): boolean {
  const d = digits.replace(/\D/g, '');
  if (d.length < 13 || d.length > 19) return false;
  let sum = 0;
  let dbl = false;
  for (let i = d.length - 1; i >= 0; i--) {
    let n = d.charCodeAt(i) - 48;
    if (dbl) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    dbl = !dbl;
  }
  return sum % 10 === 0;
}

/** Find all PII matches with their positions (detection only). */
export function detectPii(content: string): PiiMatch[] {
  const rules = initPiiRules();
  const matches: PiiMatch[] = [];
  for (const rule of rules) {
    rule.regex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = rule.regex.exec(content)) !== null) {
      const text = m[0];
      if (m.index === rule.regex.lastIndex) rule.regex.lastIndex++; // avoid zero-width loop
      if (rule.luhn && !luhnValid(text)) continue;
      matches.push({
        ruleId: rule.id,
        category: rule.category,
        severity: rule.severity,
        action: rule.action,
        replacement: rule.replacement,
        start: m.index,
        end: m.index + text.length,
        priority: rule.priority,
      });
    }
  }
  return matches;
}
