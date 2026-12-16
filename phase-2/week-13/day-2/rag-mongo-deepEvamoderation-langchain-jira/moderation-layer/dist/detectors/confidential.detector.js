"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.initConfidentialRules = initConfidentialRules;
exports.resetConfidentialRulesCache = resetConfidentialRulesCache;
exports.detectConfidential = detectConfidential;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const js_yaml_1 = __importDefault(require("js-yaml"));
const severity_1 = require("../decision/severity");
const logger_1 = require("../utils/logger");
const VALID_ACTIONS = ['ALLOW', 'WARN', 'MASK', 'SAFE_RESPONSE', 'ESCALATE', 'BLOCK'];
let cached = null;
function rulesPath() {
    const dir = path_1.default.resolve(process.env.CONFIG_DIR || './config');
    return path_1.default.join(dir, process.env.CONFIDENTIAL_RULES_FILE || 'confidential-rules.yaml');
}
function initConfidentialRules(force = false) {
    if (cached && !force)
        return cached;
    const file = rulesPath();
    const doc = js_yaml_1.default.load(fs_1.default.readFileSync(file, 'utf8'));
    if (!doc || typeof doc !== 'object')
        throw new Error(`confidential-rules: invalid file ${file}`);
    if (typeof doc.version !== 'string')
        throw new Error('confidential-rules: missing version');
    if (!doc.classifications || typeof doc.classifications !== 'object')
        throw new Error('confidential-rules: missing classifications');
    if (!Array.isArray(doc.rules) || doc.rules.length === 0)
        throw new Error('confidential-rules: rules must be a non-empty array');
    const classifications = {};
    for (const [name, raw] of Object.entries(doc.classifications)) {
        const unauthorizedAction = raw.unauthorizedAction;
        const authorizedAction = raw.authorizedAction;
        if (!VALID_ACTIONS.includes(unauthorizedAction))
            throw new Error(`classification ${name}: invalid unauthorizedAction`);
        if (!VALID_ACTIONS.includes(authorizedAction))
            throw new Error(`classification ${name}: invalid authorizedAction`);
        classifications[name] = {
            precedence: typeof raw.precedence === 'number' ? raw.precedence : 0,
            severity: raw.severity || 'MEDIUM',
            unauthorizedAction,
            authorizedAction,
            authorizedRoles: Array.isArray(raw.authorizedRoles) ? raw.authorizedRoles : [],
        };
    }
    const seen = new Set();
    const rules = doc.rules.map((r, i) => {
        const where = `confidential-rules[${i}]`;
        if (typeof r.id !== 'string')
            throw new Error(`${where}: missing id`);
        if (seen.has(r.id))
            throw new Error(`${where}: duplicate id ${r.id}`);
        seen.add(r.id);
        if (typeof r.classification !== 'string' || !classifications[r.classification])
            throw new Error(`${where} (${r.id}): unknown classification`);
        if (typeof r.pattern !== 'string')
            throw new Error(`${where} (${r.id}): missing pattern`);
        const flags = typeof r.flags === 'string' ? r.flags : 'g';
        let regex;
        try {
            regex = new RegExp(r.pattern, flags.includes('g') ? flags : `${flags}g`);
        }
        catch (err) {
            throw new Error(`${where} (${r.id}): invalid regex: ${err.message}`);
        }
        return { id: r.id, classification: r.classification, regex };
    });
    cached = { classifications, rules };
    logger_1.logger.info({ ruleCount: rules.length }, 'Confidential rules compiled');
    return cached;
}
function resetConfidentialRulesCache() {
    cached = null;
}
/**
 * Detect confidential markers and resolve action from authorization context.
 * @param roles the caller's/end-user's entitlement roles (authorization context)
 */
function detectConfidential(content, roles = []) {
    const ruleSet = initConfidentialRules();
    // classification -> { count, firstRuleId }
    const hits = new Map();
    for (const rule of ruleSet.rules) {
        rule.regex.lastIndex = 0;
        const m = content.match(rule.regex);
        if (m && m.length > 0) {
            const existing = hits.get(rule.classification);
            if (existing)
                existing.count += m.length;
            else
                hits.set(rule.classification, { count: m.length, ruleId: rule.id });
        }
    }
    const findings = [];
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
    let primary = null;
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
        recommendedAction: (0, severity_1.highestAction)(findings.map((f) => f.recommendedAction)),
        ruleId: primary ? primary.ruleId : null,
        findings,
    };
}
//# sourceMappingURL=confidential.detector.js.map