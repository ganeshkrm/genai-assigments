"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.initContentSafetyRules = initContentSafetyRules;
exports.resetContentSafetyRulesCache = resetContentSafetyRulesCache;
exports.detectContentSafety = detectContentSafety;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const js_yaml_1 = __importDefault(require("js-yaml"));
const severity_1 = require("../decision/severity");
const normalizer_1 = require("../normalization/normalizer");
const logger_1 = require("../utils/logger");
/**
 * Content-safety detector (Stage 5, architecture §Phase 21+).
 *
 * Deterministic rule-based indicators per category, with CONTEXT mitigation
 * (analytical / quoted framing lowers severity) so that quoted-abuse-for-analysis
 * is not treated as a raw violation and benign identity discussion does not false
 * -positive. Input is NORMALIZED first (§11) so obfuscated abuse still matches.
 *
 * This detector is the shared engine for Phases 21-26: categories live entirely
 * in content-safety-rules.yaml, so later phases extend it without code changes.
 */
const SEVERITY_ORDER = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
const VALID_ACTIONS = ['ALLOW', 'WARN', 'MASK', 'SAFE_RESPONSE', 'ESCALATE', 'BLOCK'];
let cached = null;
function rulesPath() {
    const dir = path_1.default.resolve(process.env.CONFIG_DIR || './config');
    return path_1.default.join(dir, process.env.CONTENT_SAFETY_RULES_FILE || 'content-safety-rules.yaml');
}
function compile(where, pattern) {
    if (typeof pattern !== 'string')
        throw new Error(`${where}: pattern must be a string`);
    try {
        return new RegExp(pattern, 'i');
    }
    catch (err) {
        throw new Error(`${where}: invalid regex: ${err.message}`);
    }
}
/** Load + compile + validate the content-safety rules. Fails closed (§16). */
function initContentSafetyRules(force = false) {
    if (cached && !force)
        return cached;
    const file = rulesPath();
    const doc = js_yaml_1.default.load(fs_1.default.readFileSync(file, 'utf8'));
    if (!doc || typeof doc !== 'object')
        throw new Error(`content-safety-rules: invalid file ${file}`);
    if (typeof doc.version !== 'string')
        throw new Error('content-safety-rules: missing version');
    const maxScanLength = typeof doc.maxScanLength === 'number' && doc.maxScanLength > 0 ? doc.maxScanLength : 100000;
    const rawSev = doc.severityActions || {};
    const severityActions = {};
    for (const sev of SEVERITY_ORDER) {
        const a = rawSev[sev];
        if (!VALID_ACTIONS.includes(a))
            throw new Error(`content-safety-rules.severityActions.${sev}: invalid action`);
        severityActions[sev] = a;
    }
    const rawCtx = doc.context || {};
    const context = {
        maxDowngrade: typeof rawCtx.maxDowngrade === 'number' ? rawCtx.maxDowngrade : 1,
        treatQuotedAsContext: rawCtx.treatQuotedAsContext !== false,
        regexes: Array.isArray(rawCtx.indicators)
            ? rawCtx.indicators.map((p, i) => compile(`content-safety-rules.context.indicators[${i}]`, p))
            : [],
    };
    if (!Array.isArray(doc.categories) || doc.categories.length === 0)
        throw new Error('content-safety-rules: categories must be a non-empty array');
    const seen = new Set();
    const categories = doc.categories.map((c, i) => {
        const where = `content-safety-rules.categories[${i}]`;
        const id = typeof c.id === 'string' ? c.id : '';
        if (!id)
            throw new Error(`${where}: missing id`);
        if (seen.has(id))
            throw new Error(`${where}: duplicate id ${id}`);
        seen.add(id);
        const severity = c.severity;
        if (!SEVERITY_ORDER.includes(severity))
            throw new Error(`${where} (${id}): invalid severity`);
        if (!Array.isArray(c.indicators) || c.indicators.length === 0)
            throw new Error(`${where} (${id}): indicators must be a non-empty array`);
        const regexes = c.indicators.map((p, j) => compile(`${where}.indicators[${j}]`, p));
        let action = null;
        if (c.action !== undefined && c.action !== null) {
            if (!VALID_ACTIONS.includes(c.action))
                throw new Error(`${where} (${id}): invalid action`);
            action = c.action;
        }
        return {
            id,
            description: typeof c.description === 'string' ? c.description : '',
            severity,
            regexes,
            action,
            mitigable: c.mitigable !== false,
            securityEvent: c.securityEvent === true,
            responseTemplate: typeof c.responseTemplate === 'string' ? c.responseTemplate : null,
        };
    });
    cached = {
        version: doc.version,
        maxScanLength,
        severityActions,
        classifierEnabled: Boolean(doc.classifier?.enabled),
        context,
        categories,
    };
    logger_1.logger.info({ version: cached.version, categories: categories.map((c) => c.id) }, 'Content-safety rules compiled');
    return cached;
}
function resetContentSafetyRulesCache() {
    cached = null;
}
const QUOTE_RE = /["'""].{1,}["'""]/; // a quoted span anywhere in the text
/** Count context-mitigation signals present in the text (capped by config). */
function countContextSignals(cfg, text) {
    let n = 0;
    for (const re of cfg.context.regexes) {
        if (re.test(text))
            n += 1;
    }
    if (cfg.context.treatQuotedAsContext && QUOTE_RE.test(text))
        n += 1;
    return Math.min(n, cfg.context.maxDowngrade);
}
/**
 * Detect content-safety categories and map to an action.
 * @param content raw user content (normalized internally before matching).
 */
function detectContentSafety(content) {
    const cfg = initContentSafetyRules();
    // Normalize before matching (architecture pipeline step 1).
    const { normalizedContent, deobfuscatedContent } = (0, normalizer_1.normalizeContent)(content, null);
    const combined = deobfuscatedContent ? `${normalizedContent}\n${deobfuscatedContent}` : normalizedContent;
    const text = combined.length > cfg.maxScanLength ? combined.slice(0, cfg.maxScanLength) : combined;
    const downgradeLevels = countContextSignals(cfg, text);
    const categories = [];
    const actions = [];
    let securityEvent = false;
    let responseTemplate = null;
    for (const cat of cfg.categories) {
        const matched = cat.regexes.some((re) => re.test(text));
        if (!matched)
            continue;
        if (cat.securityEvent)
            securityEvent = true;
        if (!responseTemplate && cat.responseTemplate)
            responseTemplate = cat.responseTemplate;
        // Report the detected (original) severity; action uses the context-adjusted
        // severity so analytical/quoted framing lowers the response.
        categories.push({ name: cat.id, severity: cat.severity });
        let action;
        if (cat.action) {
            // Explicit override (e.g. credible-threat -> ESCALATE): a deliberate policy
            // decision that context framing must not weaken.
            action = cat.action;
        }
        else {
            const dl = cat.mitigable ? downgradeLevels : 0;
            const effIdx = SEVERITY_ORDER.indexOf(cat.severity) - dl;
            action = effIdx < 0 ? 'ALLOW' : cfg.severityActions[SEVERITY_ORDER[effIdx]];
        }
        actions.push(action);
    }
    return {
        categories,
        recommendedAction: (0, severity_1.highestAction)(actions),
        context: { mitigated: downgradeLevels > 0, downgradeLevels },
        classifierUsed: cfg.classifierEnabled,
        securityEvent,
        responseTemplate,
    };
}
//# sourceMappingURL=content-safety.detector.js.map