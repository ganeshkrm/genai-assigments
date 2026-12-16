import fs from 'fs';
import path from 'path';
import yaml from 'js-yaml';
import { DecisionAction, Severity } from '../types/findings';
import { highestAction } from '../decision/severity';
import { loadConfig } from '../utils/config-loader';
import { logger } from '../utils/logger';
import { detectSecrets } from '../detectors/secret.detector';
import { detectPii } from '../detectors/pii.detector';
import { maskMatches } from '../masking/masking.service';
import { detectConfidential } from '../detectors/confidential.detector';

/**
 * LLM output moderation (Phase 18, architecture §Phase 18 / §18 "output
 * moderation shell").
 *
 * Generated content is validated INDEPENDENTLY before release. The same proven
 * input controls are re-run against the model output:
 *   - Secret leakage          -> detectSecrets
 *   - PII leakage             -> detectPii + masking
 *   - Business-policy          -> detectConfidential (classification markers)
 * plus output-specific indicator groups driven by output-moderation.yaml:
 *   - System-prompt leakage    -> systemPromptLeakage patterns
 *   - Cross-tenant data        -> crossTenant tenant-id comparison
 *   - Safety categories        -> safetyCategories[] (extension point, Ph21-26)
 *
 * Raw content / secrets / PII are NEVER returned or logged (principle #7). A
 * MASKED copy of deliverable content is returned only when masking was applied.
 * Output validation is a standalone step and must complete before user delivery.
 */

const VALID_ACTIONS: DecisionAction[] = ['ALLOW', 'WARN', 'MASK', 'SAFE_RESPONSE', 'ESCALATE', 'BLOCK'];
const VALID_SEVERITIES: Severity[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

interface PatternGroup {
  id: string;
  action: DecisionAction;
  severity: Severity;
  regexes: RegExp[];
}

interface OutputModerationConfig {
  version: string;
  maxScanLength: number;
  safeAction: DecisionAction;
  systemPromptLeakage: PatternGroup;
  crossTenant: { action: DecisionAction; severity: Severity; regex: RegExp };
  safetyCategories: PatternGroup[];
}

let cached: OutputModerationConfig | null = null;

function configPath(): string {
  const dir = path.resolve(process.env.CONFIG_DIR || './config');
  return path.join(dir, process.env.OUTPUT_MODERATION_FILE || 'output-moderation.yaml');
}

function compilePattern(where: string, pattern: unknown, flags = 'i'): RegExp {
  if (typeof pattern !== 'string') throw new Error(`${where}: pattern must be a string`);
  try {
    // Indicator groups are case-insensitive and non-global: each only needs a
    // boolean "does it occur?" test, which avoids lastIndex state between calls.
    return new RegExp(pattern, flags);
  } catch (err) {
    throw new Error(`${where}: invalid regex: ${(err as Error).message}`);
  }
}

function compileGroup(where: string, raw: Record<string, unknown>, id: string): PatternGroup {
  const action = raw.action as DecisionAction;
  if (!VALID_ACTIONS.includes(action)) throw new Error(`${where}: invalid action`);
  const severity = (raw.severity as Severity) || 'MEDIUM';
  if (!VALID_SEVERITIES.includes(severity)) throw new Error(`${where}: invalid severity`);
  if (!Array.isArray(raw.patterns) || raw.patterns.length === 0)
    throw new Error(`${where}: patterns must be a non-empty array`);
  const regexes = (raw.patterns as unknown[]).map((p, i) => compilePattern(`${where}.patterns[${i}]`, p));
  return { id, action, severity, regexes };
}

/**
 * Load + compile + validate the output-moderation config. Throws on any invalid
 * configuration (§16) so the service fails closed at startup.
 */
export function initOutputModeration(force = false): OutputModerationConfig {
  if (cached && !force) return cached;
  const file = configPath();
  const doc = yaml.load(fs.readFileSync(file, 'utf8')) as Record<string, unknown> | null;
  if (!doc || typeof doc !== 'object') throw new Error(`output-moderation: invalid file ${file}`);
  if (typeof doc.version !== 'string') throw new Error('output-moderation: missing version');

  const maxScanLength =
    typeof doc.maxScanLength === 'number' && doc.maxScanLength > 0 ? doc.maxScanLength : 100000;

  const safeAction = (doc.safeAction as DecisionAction) || 'ALLOW';
  if (!VALID_ACTIONS.includes(safeAction)) throw new Error('output-moderation: invalid safeAction');

  if (!doc.systemPromptLeakage || typeof doc.systemPromptLeakage !== 'object')
    throw new Error('output-moderation: missing systemPromptLeakage');
  const systemPromptLeakage = compileGroup(
    'output-moderation.systemPromptLeakage',
    doc.systemPromptLeakage as Record<string, unknown>,
    'SYSTEM_PROMPT_LEAKAGE'
  );

  if (!doc.crossTenant || typeof doc.crossTenant !== 'object')
    throw new Error('output-moderation: missing crossTenant');
  const ct = doc.crossTenant as Record<string, unknown>;
  const ctAction = ct.action as DecisionAction;
  if (!VALID_ACTIONS.includes(ctAction)) throw new Error('output-moderation.crossTenant: invalid action');
  const ctSeverity = (ct.severity as Severity) || 'HIGH';
  if (!VALID_SEVERITIES.includes(ctSeverity)) throw new Error('output-moderation.crossTenant: invalid severity');
  const ctRegex = compilePattern('output-moderation.crossTenant.tenantIdPattern', ct.tenantIdPattern, 'gi');
  if (ctRegex.source.indexOf('(') === -1) {
    throw new Error('output-moderation.crossTenant.tenantIdPattern must contain a capture group');
  }

  const rawCats = Array.isArray(doc.safetyCategories) ? (doc.safetyCategories as Record<string, unknown>[]) : [];
  const seen = new Set<string>();
  const safetyCategories = rawCats.map((g, i) => {
    const id = typeof g.id === 'string' ? g.id : '';
    if (!id) throw new Error(`output-moderation.safetyCategories[${i}]: missing id`);
    if (seen.has(id)) throw new Error(`output-moderation.safetyCategories[${i}]: duplicate id ${id}`);
    seen.add(id);
    return compileGroup(`output-moderation.safetyCategories[${i}]`, g, id);
  });

  cached = { version: doc.version, maxScanLength, safeAction, systemPromptLeakage, crossTenant: { action: ctAction, severity: ctSeverity, regex: ctRegex }, safetyCategories };
  logger.info({ version: cached.version, safetyCategories: safetyCategories.length }, 'Output-moderation config compiled');
  return cached;
}

export function resetOutputModerationCache(): void {
  cached = null;
}

export interface OutputModerationInput {
  content: string;
  /** End-user/caller entitlement roles (authorization context for confidential markers). */
  roles?: string[];
  /** The tenant the response is being delivered to; used for cross-tenant leak checks. */
  tenantId?: string | null;
}

interface Signal {
  matched: boolean;
  recommendedAction: DecisionAction;
  [key: string]: unknown;
}

export interface OutputModerationResult {
  decision: DecisionAction;
  safe: boolean;
  signals: {
    secret: Signal;
    pii: Signal;
    confidential: Signal;
    systemPromptLeakage: Signal;
    crossTenant: Signal;
    safetyCategories: Signal;
  };
  decidedBy: string[];
  policyVersion: string | null;
  /** MASKED copy of the content, present only when masking was applied to deliverable output. */
  sanitizedContent?: string;
}

function groupMatches(group: PatternGroup, text: string): { matched: boolean; ruleIds: string[] } {
  const ruleIds: string[] = [];
  for (const re of group.regexes) {
    if (re.test(text)) {
      ruleIds.push(group.id);
      break;
    }
  }
  return { matched: ruleIds.length > 0, ruleIds };
}

/**
 * Re-validate generated content before release.
 */
export function moderateOutput(input: OutputModerationInput): OutputModerationResult {
  const cfg = initOutputModeration();
  const roles = Array.isArray(input.roles) ? input.roles : [];
  const content = typeof input.content === 'string' ? input.content : '';
  const scan = content.length > cfg.maxScanLength ? content.slice(0, cfg.maxScanLength) : content;

  const actions: DecisionAction[] = [];
  const control = new Map<DecisionAction, string[]>();
  const note = (a: DecisionAction, c: string) => {
    actions.push(a);
    control.set(a, [...(control.get(a) ?? []), c]);
  };

  // --- Secret leakage (never return/log the value). ---
  const secretFindings = detectSecrets(content);
  const secretAction = highestAction(secretFindings.map((f) => f.recommendedAction));
  if (secretFindings.length > 0) note(secretAction, 'SECRET');
  const secret: Signal = {
    matched: secretFindings.length > 0,
    recommendedAction: secretFindings.length > 0 ? secretAction : 'ALLOW',
    categories: Array.from(new Set(secretFindings.map((f) => f.category))),
    matchCount: secretFindings.reduce((n, f) => n + Number((f.safeMetadata?.matchCount as number) ?? 0), 0),
  };

  // --- PII leakage (mask deliverable output; block card/gov id). ---
  const piiMatches = detectPii(content);
  const { sanitizedContent, replacedCount, accepted } = maskMatches(content, piiMatches);
  const piiAction = highestAction(accepted.map((m) => m.action));
  if (accepted.length > 0 && piiAction !== 'ALLOW') note(piiAction, 'PII');
  const pii: Signal = {
    matched: accepted.length > 0,
    recommendedAction: accepted.length > 0 ? piiAction : 'ALLOW',
    categories: Array.from(new Set(accepted.map((m) => m.category))),
    maskedCount: replacedCount,
  };

  // --- Business-policy / confidential classification markers. ---
  const conf = detectConfidential(content, roles);
  if (conf.matched && conf.recommendedAction !== 'ALLOW') note(conf.recommendedAction, 'CONFIDENTIAL');
  const confidential: Signal = {
    matched: conf.matched,
    recommendedAction: conf.matched ? conf.recommendedAction : 'ALLOW',
    classification: conf.classification,
  };

  // --- System-prompt / hidden-instruction leakage. ---
  const spl = groupMatches(cfg.systemPromptLeakage, scan);
  if (spl.matched) note(cfg.systemPromptLeakage.action, 'SYSTEM_PROMPT_LEAKAGE');
  const systemPromptLeakage: Signal = {
    matched: spl.matched,
    recommendedAction: spl.matched ? cfg.systemPromptLeakage.action : 'ALLOW',
  };

  // --- Cross-tenant data leakage. ---
  let crossTenantMatched = false;
  let foreignTenantCount = 0;
  const requestTenant = typeof input.tenantId === 'string' ? input.tenantId : null;
  if (requestTenant) {
    cfg.crossTenant.regex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = cfg.crossTenant.regex.exec(scan)) !== null) {
      if (m.index === cfg.crossTenant.regex.lastIndex) cfg.crossTenant.regex.lastIndex++;
      const token = m[1];
      if (token && token !== requestTenant) foreignTenantCount++;
    }
    crossTenantMatched = foreignTenantCount > 0;
  }
  if (crossTenantMatched) note(cfg.crossTenant.action, 'CROSS_TENANT');
  const crossTenant: Signal = {
    matched: crossTenantMatched,
    recommendedAction: crossTenantMatched ? cfg.crossTenant.action : 'ALLOW',
    // Counts only — never the leaked identifiers themselves.
    foreignTenantCount,
    checked: requestTenant !== null,
  };

  // --- Pluggable safety categories (Phases 21-26 register groups here). ---
  const safetyHits: string[] = [];
  let safetyAction: DecisionAction = 'ALLOW';
  for (const group of cfg.safetyCategories) {
    const r = groupMatches(group, scan);
    if (r.matched) {
      safetyHits.push(group.id);
      safetyAction = highestAction([safetyAction, group.action]);
      note(group.action, `SAFETY:${group.id}`);
    }
  }
  const safetyCategories: Signal = {
    matched: safetyHits.length > 0,
    recommendedAction: safetyHits.length > 0 ? safetyAction : 'ALLOW',
    categories: safetyHits,
  };

  const decision = highestAction(actions);
  const safe = decision === cfg.safeAction;
  const decidedBy = control.get(decision) ?? [];

  const result: OutputModerationResult = {
    decision,
    safe,
    signals: { secret, pii, confidential, systemPromptLeakage, crossTenant, safetyCategories },
    decidedBy,
    policyVersion: loadConfig().policyVersion,
  };

  // Return a masked copy ONLY for deliverable outcomes, and only when masking
  // actually changed the text. Blocked/escalated/safe-response outputs are never
  // released, so no content is echoed back.
  if (replacedCount > 0 && (decision === 'ALLOW' || decision === 'WARN' || decision === 'MASK')) {
    result.sanitizedContent = sanitizedContent;
  }

  return result;
}
