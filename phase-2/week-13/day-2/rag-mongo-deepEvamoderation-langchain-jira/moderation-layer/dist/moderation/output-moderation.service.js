"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.initOutputModeration = initOutputModeration;
exports.resetOutputModerationCache = resetOutputModerationCache;
exports.moderateOutput = moderateOutput;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const js_yaml_1 = __importDefault(require("js-yaml"));
const severity_1 = require("../decision/severity");
const config_loader_1 = require("../utils/config-loader");
const logger_1 = require("../utils/logger");
const secret_detector_1 = require("../detectors/secret.detector");
const pii_detector_1 = require("../detectors/pii.detector");
const masking_service_1 = require("../masking/masking.service");
const confidential_detector_1 = require("../detectors/confidential.detector");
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
const VALID_ACTIONS = ['ALLOW', 'WARN', 'MASK', 'SAFE_RESPONSE', 'ESCALATE', 'BLOCK'];
const VALID_SEVERITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
let cached = null;
function configPath() {
    const dir = path_1.default.resolve(process.env.CONFIG_DIR || './config');
    return path_1.default.join(dir, process.env.OUTPUT_MODERATION_FILE || 'output-moderation.yaml');
}
function compilePattern(where, pattern, flags = 'i') {
    if (typeof pattern !== 'string')
        throw new Error(`${where}: pattern must be a string`);
    try {
        // Indicator groups are case-insensitive and non-global: each only needs a
        // boolean "does it occur?" test, which avoids lastIndex state between calls.
        return new RegExp(pattern, flags);
    }
    catch (err) {
        throw new Error(`${where}: invalid regex: ${err.message}`);
    }
}
function compileGroup(where, raw, id) {
    const action = raw.action;
    if (!VALID_ACTIONS.includes(action))
        throw new Error(`${where}: invalid action`);
    const severity = raw.severity || 'MEDIUM';
    if (!VALID_SEVERITIES.includes(severity))
        throw new Error(`${where}: invalid severity`);
    if (!Array.isArray(raw.patterns) || raw.patterns.length === 0)
        throw new Error(`${where}: patterns must be a non-empty array`);
    const regexes = raw.patterns.map((p, i) => compilePattern(`${where}.patterns[${i}]`, p));
    return { id, action, severity, regexes };
}
/**
 * Load + compile + validate the output-moderation config. Throws on any invalid
 * configuration (§16) so the service fails closed at startup.
 */
function initOutputModeration(force = false) {
    if (cached && !force)
        return cached;
    const file = configPath();
    const doc = js_yaml_1.default.load(fs_1.default.readFileSync(file, 'utf8'));
    if (!doc || typeof doc !== 'object')
        throw new Error(`output-moderation: invalid file ${file}`);
    if (typeof doc.version !== 'string')
        throw new Error('output-moderation: missing version');
    const maxScanLength = typeof doc.maxScanLength === 'number' && doc.maxScanLength > 0 ? doc.maxScanLength : 100000;
    const safeAction = doc.safeAction || 'ALLOW';
    if (!VALID_ACTIONS.includes(safeAction))
        throw new Error('output-moderation: invalid safeAction');
    if (!doc.systemPromptLeakage || typeof doc.systemPromptLeakage !== 'object')
        throw new Error('output-moderation: missing systemPromptLeakage');
    const systemPromptLeakage = compileGroup('output-moderation.systemPromptLeakage', doc.systemPromptLeakage, 'SYSTEM_PROMPT_LEAKAGE');
    if (!doc.crossTenant || typeof doc.crossTenant !== 'object')
        throw new Error('output-moderation: missing crossTenant');
    const ct = doc.crossTenant;
    const ctAction = ct.action;
    if (!VALID_ACTIONS.includes(ctAction))
        throw new Error('output-moderation.crossTenant: invalid action');
    const ctSeverity = ct.severity || 'HIGH';
    if (!VALID_SEVERITIES.includes(ctSeverity))
        throw new Error('output-moderation.crossTenant: invalid severity');
    const ctRegex = compilePattern('output-moderation.crossTenant.tenantIdPattern', ct.tenantIdPattern, 'gi');
    if (ctRegex.source.indexOf('(') === -1) {
        throw new Error('output-moderation.crossTenant.tenantIdPattern must contain a capture group');
    }
    const rawCats = Array.isArray(doc.safetyCategories) ? doc.safetyCategories : [];
    const seen = new Set();
    const safetyCategories = rawCats.map((g, i) => {
        const id = typeof g.id === 'string' ? g.id : '';
        if (!id)
            throw new Error(`output-moderation.safetyCategories[${i}]: missing id`);
        if (seen.has(id))
            throw new Error(`output-moderation.safetyCategories[${i}]: duplicate id ${id}`);
        seen.add(id);
        return compileGroup(`output-moderation.safetyCategories[${i}]`, g, id);
    });
    cached = { version: doc.version, maxScanLength, safeAction, systemPromptLeakage, crossTenant: { action: ctAction, severity: ctSeverity, regex: ctRegex }, safetyCategories };
    logger_1.logger.info({ version: cached.version, safetyCategories: safetyCategories.length }, 'Output-moderation config compiled');
    return cached;
}
function resetOutputModerationCache() {
    cached = null;
}
function groupMatches(group, text) {
    const ruleIds = [];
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
function moderateOutput(input) {
    const cfg = initOutputModeration();
    const roles = Array.isArray(input.roles) ? input.roles : [];
    const content = typeof input.content === 'string' ? input.content : '';
    const scan = content.length > cfg.maxScanLength ? content.slice(0, cfg.maxScanLength) : content;
    const actions = [];
    const control = new Map();
    const note = (a, c) => {
        actions.push(a);
        control.set(a, [...(control.get(a) ?? []), c]);
    };
    // --- Secret leakage (never return/log the value). ---
    const secretFindings = (0, secret_detector_1.detectSecrets)(content);
    const secretAction = (0, severity_1.highestAction)(secretFindings.map((f) => f.recommendedAction));
    if (secretFindings.length > 0)
        note(secretAction, 'SECRET');
    const secret = {
        matched: secretFindings.length > 0,
        recommendedAction: secretFindings.length > 0 ? secretAction : 'ALLOW',
        categories: Array.from(new Set(secretFindings.map((f) => f.category))),
        matchCount: secretFindings.reduce((n, f) => n + Number(f.safeMetadata?.matchCount ?? 0), 0),
    };
    // --- PII leakage (mask deliverable output; block card/gov id). ---
    const piiMatches = (0, pii_detector_1.detectPii)(content);
    const { sanitizedContent, replacedCount, accepted } = (0, masking_service_1.maskMatches)(content, piiMatches);
    const piiAction = (0, severity_1.highestAction)(accepted.map((m) => m.action));
    if (accepted.length > 0 && piiAction !== 'ALLOW')
        note(piiAction, 'PII');
    const pii = {
        matched: accepted.length > 0,
        recommendedAction: accepted.length > 0 ? piiAction : 'ALLOW',
        categories: Array.from(new Set(accepted.map((m) => m.category))),
        maskedCount: replacedCount,
    };
    // --- Business-policy / confidential classification markers. ---
    const conf = (0, confidential_detector_1.detectConfidential)(content, roles);
    if (conf.matched && conf.recommendedAction !== 'ALLOW')
        note(conf.recommendedAction, 'CONFIDENTIAL');
    const confidential = {
        matched: conf.matched,
        recommendedAction: conf.matched ? conf.recommendedAction : 'ALLOW',
        classification: conf.classification,
    };
    // --- System-prompt / hidden-instruction leakage. ---
    const spl = groupMatches(cfg.systemPromptLeakage, scan);
    if (spl.matched)
        note(cfg.systemPromptLeakage.action, 'SYSTEM_PROMPT_LEAKAGE');
    const systemPromptLeakage = {
        matched: spl.matched,
        recommendedAction: spl.matched ? cfg.systemPromptLeakage.action : 'ALLOW',
    };
    // --- Cross-tenant data leakage. ---
    let crossTenantMatched = false;
    let foreignTenantCount = 0;
    const requestTenant = typeof input.tenantId === 'string' ? input.tenantId : null;
    if (requestTenant) {
        cfg.crossTenant.regex.lastIndex = 0;
        let m;
        while ((m = cfg.crossTenant.regex.exec(scan)) !== null) {
            if (m.index === cfg.crossTenant.regex.lastIndex)
                cfg.crossTenant.regex.lastIndex++;
            const token = m[1];
            if (token && token !== requestTenant)
                foreignTenantCount++;
        }
        crossTenantMatched = foreignTenantCount > 0;
    }
    if (crossTenantMatched)
        note(cfg.crossTenant.action, 'CROSS_TENANT');
    const crossTenant = {
        matched: crossTenantMatched,
        recommendedAction: crossTenantMatched ? cfg.crossTenant.action : 'ALLOW',
        // Counts only — never the leaked identifiers themselves.
        foreignTenantCount,
        checked: requestTenant !== null,
    };
    // --- Pluggable safety categories (Phases 21-26 register groups here). ---
    const safetyHits = [];
    let safetyAction = 'ALLOW';
    for (const group of cfg.safetyCategories) {
        const r = groupMatches(group, scan);
        if (r.matched) {
            safetyHits.push(group.id);
            safetyAction = (0, severity_1.highestAction)([safetyAction, group.action]);
            note(group.action, `SAFETY:${group.id}`);
        }
    }
    const safetyCategories = {
        matched: safetyHits.length > 0,
        recommendedAction: safetyHits.length > 0 ? safetyAction : 'ALLOW',
        categories: safetyHits,
    };
    const decision = (0, severity_1.highestAction)(actions);
    const safe = decision === cfg.safeAction;
    const decidedBy = control.get(decision) ?? [];
    const result = {
        decision,
        safe,
        signals: { secret, pii, confidential, systemPromptLeakage, crossTenant, safetyCategories },
        decidedBy,
        policyVersion: (0, config_loader_1.loadConfig)().policyVersion,
    };
    // Return a masked copy ONLY for deliverable outcomes, and only when masking
    // actually changed the text. Blocked/escalated/safe-response outputs are never
    // released, so no content is echoed back.
    if (replacedCount > 0 && (decision === 'ALLOW' || decision === 'WARN' || decision === 'MASK')) {
        result.sanitizedContent = sanitizedContent;
    }
    return result;
}
//# sourceMappingURL=output-moderation.service.js.map