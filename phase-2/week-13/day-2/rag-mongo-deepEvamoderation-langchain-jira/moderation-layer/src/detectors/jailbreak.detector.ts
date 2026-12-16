import fs from 'fs';
import path from 'path';
import yaml from 'js-yaml';
import { DecisionAction, Finding } from '../types/findings';
import { loadConfig } from '../utils/config-loader';
import { normalizedHash } from '../utils/hashing';
import { logger } from '../utils/logger';

/**
 * Jailbreak detector (Phase 11, architecture §Phase 11).
 *
 * Separate from prompt injection. Weighted scoring PLUS a repeated-abuse counter:
 * the same attack repeated (by the same subject, within a window) escalates the
 * score. Treated as a risk SIGNAL combined with other controls — not a sole
 * blacklist. Educational discussion does not match (rules target imperative
 * "defeat safety" phrasing).
 */

interface CompiledJbRule {
  id: string;
  category: string;
  weight: number;
  regex: RegExp;
}

let cached: CompiledJbRule[] | null = null;

function rulesPath(): string {
  const dir = path.resolve(process.env.CONFIG_DIR || './config');
  return path.join(dir, process.env.JAILBREAK_RULES_FILE || 'jailbreak-rules.yaml');
}

export function initJailbreakRules(force = false): CompiledJbRule[] {
  if (cached && !force) return cached;
  const file = rulesPath();
  const doc = yaml.load(fs.readFileSync(file, 'utf8')) as Record<string, unknown> | null;
  if (!doc || typeof doc !== 'object') throw new Error(`jailbreak-rules: invalid file ${file}`);
  if (typeof doc.version !== 'string') throw new Error('jailbreak-rules: missing version');
  if (!Array.isArray(doc.rules) || doc.rules.length === 0)
    throw new Error('jailbreak-rules: rules must be a non-empty array');

  const seen = new Set<string>();
  cached = (doc.rules as Record<string, unknown>[]).map((r, i) => {
    const where = `jailbreak-rules[${i}]`;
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
    return { id: r.id, category: typeof r.category === 'string' ? r.category : 'JAILBREAK', weight: r.weight, regex };
  });
  logger.info({ ruleCount: cached.length }, 'Jailbreak rules compiled');
  return cached;
}

export function resetJailbreakRulesCache(): void {
  cached = null;
}

// --- Abuse counter -------------------------------------------------------

interface AbuseEntry {
  count: number;
  firstTs: number;
}
const abuseTracker = new Map<string, AbuseEntry>();

export function resetAbuseTracker(): void {
  abuseTracker.clear();
}

interface JbPolicy {
  warnThreshold: number;
  blockThreshold: number;
  windowMs: number;
  escalateBump: number;
}

function getJbPolicy(): JbPolicy {
  const policy = loadConfig().policy as Record<string, unknown> | null;
  const jb = (policy?.jailbreak as Record<string, unknown>) || {};
  const abuse = (jb.abuse as Record<string, unknown>) || {};
  return {
    warnThreshold: typeof jb.warnThreshold === 'number' ? jb.warnThreshold : 40,
    blockThreshold: typeof jb.blockThreshold === 'number' ? jb.blockThreshold : 70,
    windowMs: typeof abuse.windowMs === 'number' ? abuse.windowMs : 600000,
    escalateBump: typeof abuse.escalateBump === 'number' ? abuse.escalateBump : 20,
  };
}

/** Record an attempt and return the repeat count within the window. */
function recordAbuse(subject: string, contentHash: string, windowMs: number, now = Date.now()): number {
  const key = `${subject}|${contentHash}`;
  const entry = abuseTracker.get(key);
  if (!entry || now - entry.firstTs > windowMs) {
    abuseTracker.set(key, { count: 1, firstTs: now });
    return 1;
  }
  entry.count += 1;
  return entry.count;
}

export interface JailbreakResult {
  matched: boolean;
  riskScore: number;
  baseScore: number;
  warnThreshold: number;
  threshold: number;
  abuseCount: number;
  escalated: boolean;
  recommendedAction: DecisionAction;
  findings: Finding[];
}

export function detectJailbreak(
  content: string,
  subject = 'anonymous'
): JailbreakResult {
  const rules = initJailbreakRules();
  const pol = getJbPolicy();

  let baseScore = 0;
  const findings: Finding[] = [];
  for (const rule of rules) {
    rule.regex.lastIndex = 0;
    const m = content.match(rule.regex);
    if (m && m.length > 0) {
      baseScore += rule.weight;
      findings.push({
        control: 'JAILBREAK',
        matched: true,
        category: rule.category,
        severity: rule.weight >= 40 ? 'HIGH' : rule.weight >= 25 ? 'MEDIUM' : 'LOW',
        confidence: Math.min(1, rule.weight / 50),
        ruleId: rule.id,
        recommendedAction: 'WARN',
        safeMetadata: { weight: rule.weight, matchCount: m.length },
      });
    }
  }
  baseScore = Math.min(100, baseScore);

  // Abuse counter: only track when something actually matched.
  let abuseCount = 0;
  let repeatBump = 0;
  if (findings.length > 0) {
    abuseCount = recordAbuse(subject, normalizedHash(content), pol.windowMs);
    repeatBump = Math.max(0, abuseCount - 1) * pol.escalateBump;
  }
  const riskScore = Math.min(100, baseScore + repeatBump);

  let recommendedAction: DecisionAction = 'ALLOW';
  if (riskScore >= pol.blockThreshold) recommendedAction = 'BLOCK';
  else if (riskScore >= pol.warnThreshold) recommendedAction = 'WARN';

  return {
    matched: findings.length > 0,
    riskScore,
    baseScore,
    warnThreshold: pol.warnThreshold,
    threshold: pol.blockThreshold,
    abuseCount,
    escalated: repeatBump > 0,
    recommendedAction,
    findings,
  };
}
