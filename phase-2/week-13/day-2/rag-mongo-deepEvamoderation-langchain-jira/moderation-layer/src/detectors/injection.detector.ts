import fs from 'fs';
import path from 'path';
import yaml from 'js-yaml';
import { DecisionAction, Finding } from '../types/findings';
import { loadConfig } from '../utils/config-loader';
import { logger } from '../utils/logger';

/**
 * Prompt-injection detector (Phase 10, architecture §Phase 10).
 *
 * Deterministic weighted scoring: riskScore = min(100, sum of matched rule
 * weights). Thresholds (warn/block) come from versioned policy. Rules target
 * imperative attack phrasing so academic/defensive discussion does not
 * false-positive. This is a RISK SIGNAL, not a complete security boundary —
 * authorization, RAG ACLs and tool permissions remain the real controls.
 */

interface CompiledInjRule {
  id: string;
  category: string;
  weight: number;
  regex: RegExp;
}

let cached: CompiledInjRule[] | null = null;

function rulesPath(): string {
  const dir = path.resolve(process.env.CONFIG_DIR || './config');
  return path.join(dir, process.env.INJECTION_RULES_FILE || 'injection-rules.yaml');
}

export function initInjectionRules(force = false): CompiledInjRule[] {
  if (cached && !force) return cached;
  const file = rulesPath();
  const doc = yaml.load(fs.readFileSync(file, 'utf8')) as Record<string, unknown> | null;
  if (!doc || typeof doc !== 'object') throw new Error(`injection-rules: invalid file ${file}`);
  if (typeof doc.version !== 'string') throw new Error('injection-rules: missing version');
  if (!Array.isArray(doc.rules) || doc.rules.length === 0)
    throw new Error('injection-rules: rules must be a non-empty array');

  const seen = new Set<string>();
  cached = (doc.rules as Record<string, unknown>[]).map((r, i) => {
    const where = `injection-rules[${i}]`;
    if (typeof r.id !== 'string') throw new Error(`${where}: missing id`);
    if (seen.has(r.id)) throw new Error(`${where}: duplicate id ${r.id}`);
    seen.add(r.id);
    if (typeof r.weight !== 'number' || r.weight <= 0) throw new Error(`${where} (${r.id}): invalid weight`);
    if (typeof r.pattern !== 'string') throw new Error(`${where} (${r.id}): missing pattern`);
    const flags = typeof r.flags === 'string' ? r.flags : 'gi';
    let regex: RegExp;
    try {
      regex = new RegExp(r.pattern, flags.includes('g') ? flags : `${flags}g`);
    } catch (err) {
      throw new Error(`${where} (${r.id}): invalid regex: ${(err as Error).message}`);
    }
    return {
      id: r.id,
      category: typeof r.category === 'string' ? r.category : 'INJECTION',
      weight: r.weight,
      regex,
    };
  });
  logger.info({ ruleCount: cached.length }, 'Injection rules compiled');
  return cached;
}

export function resetInjectionRulesCache(): void {
  cached = null;
}

export interface InjectionThresholds {
  warnThreshold: number;
  blockThreshold: number;
}

export function getInjectionThresholds(): InjectionThresholds {
  const policy = loadConfig().policy as Record<string, unknown> | null;
  const pi = (policy?.promptInjection as Partial<InjectionThresholds>) || {};
  return {
    warnThreshold: typeof pi.warnThreshold === 'number' ? pi.warnThreshold : 30,
    blockThreshold: typeof pi.blockThreshold === 'number' ? pi.blockThreshold : 70,
  };
}

export interface InjectionResult {
  matched: boolean;
  riskScore: number;
  warnThreshold: number;
  threshold: number; // block threshold (architecture response shape)
  recommendedAction: DecisionAction;
  findings: Finding[];
}

/**
 * Score content for prompt-injection risk.
 * @param source "DIRECT" (user prompt) or "INDIRECT" (retrieved/tool content).
 */
export function detectInjection(content: string, source: 'DIRECT' | 'INDIRECT' = 'DIRECT'): InjectionResult {
  const rules = initInjectionRules();
  const { warnThreshold, blockThreshold } = getInjectionThresholds();

  let score = 0;
  const findings: Finding[] = [];
  for (const rule of rules) {
    rule.regex.lastIndex = 0;
    const m = content.match(rule.regex);
    if (m && m.length > 0) {
      score += rule.weight;
      findings.push({
        control: 'INJECTION',
        matched: true,
        category: rule.category,
        severity: rule.weight >= 40 ? 'HIGH' : rule.weight >= 25 ? 'MEDIUM' : 'LOW',
        confidence: Math.min(1, rule.weight / 50),
        ruleId: rule.id,
        recommendedAction: 'WARN',
        safeMetadata: { weight: rule.weight, matchCount: m.length, source },
      });
    }
  }
  const riskScore = Math.min(100, score);

  let recommendedAction: DecisionAction = 'ALLOW';
  if (riskScore >= blockThreshold) recommendedAction = 'BLOCK';
  else if (riskScore >= warnThreshold) recommendedAction = 'WARN';

  return {
    matched: findings.length > 0,
    riskScore,
    warnThreshold,
    threshold: blockThreshold,
    recommendedAction,
    findings,
  };
}
