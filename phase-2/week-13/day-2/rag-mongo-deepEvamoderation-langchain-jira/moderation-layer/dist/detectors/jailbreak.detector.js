"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.initJailbreakRules = initJailbreakRules;
exports.resetJailbreakRulesCache = resetJailbreakRulesCache;
exports.resetAbuseTracker = resetAbuseTracker;
exports.detectJailbreak = detectJailbreak;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const js_yaml_1 = __importDefault(require("js-yaml"));
const config_loader_1 = require("../utils/config-loader");
const hashing_1 = require("../utils/hashing");
const logger_1 = require("../utils/logger");
let cached = null;
function rulesPath() {
    const dir = path_1.default.resolve(process.env.CONFIG_DIR || './config');
    return path_1.default.join(dir, process.env.JAILBREAK_RULES_FILE || 'jailbreak-rules.yaml');
}
function initJailbreakRules(force = false) {
    if (cached && !force)
        return cached;
    const file = rulesPath();
    const doc = js_yaml_1.default.load(fs_1.default.readFileSync(file, 'utf8'));
    if (!doc || typeof doc !== 'object')
        throw new Error(`jailbreak-rules: invalid file ${file}`);
    if (typeof doc.version !== 'string')
        throw new Error('jailbreak-rules: missing version');
    if (!Array.isArray(doc.rules) || doc.rules.length === 0)
        throw new Error('jailbreak-rules: rules must be a non-empty array');
    const seen = new Set();
    cached = doc.rules.map((r, i) => {
        const where = `jailbreak-rules[${i}]`;
        if (typeof r.id !== 'string')
            throw new Error(`${where}: missing id`);
        if (seen.has(r.id))
            throw new Error(`${where}: duplicate id ${r.id}`);
        seen.add(r.id);
        if (typeof r.weight !== 'number' || r.weight <= 0)
            throw new Error(`${where} (${r.id}): invalid weight`);
        if (typeof r.pattern !== 'string')
            throw new Error(`${where} (${r.id}): missing pattern`);
        const flags = typeof r.flags === 'string' ? r.flags : 'gi';
        let regex;
        try {
            regex = new RegExp(r.pattern, flags.includes('g') ? flags : `${flags}g`);
        }
        catch (err) {
            throw new Error(`${where} (${r.id}): invalid regex: ${err.message}`);
        }
        return { id: r.id, category: typeof r.category === 'string' ? r.category : 'JAILBREAK', weight: r.weight, regex };
    });
    logger_1.logger.info({ ruleCount: cached.length }, 'Jailbreak rules compiled');
    return cached;
}
function resetJailbreakRulesCache() {
    cached = null;
}
const abuseTracker = new Map();
function resetAbuseTracker() {
    abuseTracker.clear();
}
function getJbPolicy() {
    const policy = (0, config_loader_1.loadConfig)().policy;
    const jb = policy?.jailbreak || {};
    const abuse = jb.abuse || {};
    return {
        warnThreshold: typeof jb.warnThreshold === 'number' ? jb.warnThreshold : 40,
        blockThreshold: typeof jb.blockThreshold === 'number' ? jb.blockThreshold : 70,
        windowMs: typeof abuse.windowMs === 'number' ? abuse.windowMs : 600000,
        escalateBump: typeof abuse.escalateBump === 'number' ? abuse.escalateBump : 20,
    };
}
/** Record an attempt and return the repeat count within the window. */
function recordAbuse(subject, contentHash, windowMs, now = Date.now()) {
    const key = `${subject}|${contentHash}`;
    const entry = abuseTracker.get(key);
    if (!entry || now - entry.firstTs > windowMs) {
        abuseTracker.set(key, { count: 1, firstTs: now });
        return 1;
    }
    entry.count += 1;
    return entry.count;
}
function detectJailbreak(content, subject = 'anonymous') {
    const rules = initJailbreakRules();
    const pol = getJbPolicy();
    let baseScore = 0;
    const findings = [];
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
        abuseCount = recordAbuse(subject, (0, hashing_1.normalizedHash)(content), pol.windowMs);
        repeatBump = Math.max(0, abuseCount - 1) * pol.escalateBump;
    }
    const riskScore = Math.min(100, baseScore + repeatBump);
    let recommendedAction = 'ALLOW';
    if (riskScore >= pol.blockThreshold)
        recommendedAction = 'BLOCK';
    else if (riskScore >= pol.warnThreshold)
        recommendedAction = 'WARN';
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
//# sourceMappingURL=jailbreak.detector.js.map