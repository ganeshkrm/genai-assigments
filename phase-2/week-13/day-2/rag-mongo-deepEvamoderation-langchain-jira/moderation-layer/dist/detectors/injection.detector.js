"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.initInjectionRules = initInjectionRules;
exports.resetInjectionRulesCache = resetInjectionRulesCache;
exports.getInjectionThresholds = getInjectionThresholds;
exports.detectInjection = detectInjection;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const js_yaml_1 = __importDefault(require("js-yaml"));
const config_loader_1 = require("../utils/config-loader");
const logger_1 = require("../utils/logger");
let cached = null;
function rulesPath() {
    const dir = path_1.default.resolve(process.env.CONFIG_DIR || './config');
    return path_1.default.join(dir, process.env.INJECTION_RULES_FILE || 'injection-rules.yaml');
}
function initInjectionRules(force = false) {
    if (cached && !force)
        return cached;
    const file = rulesPath();
    const doc = js_yaml_1.default.load(fs_1.default.readFileSync(file, 'utf8'));
    if (!doc || typeof doc !== 'object')
        throw new Error(`injection-rules: invalid file ${file}`);
    if (typeof doc.version !== 'string')
        throw new Error('injection-rules: missing version');
    if (!Array.isArray(doc.rules) || doc.rules.length === 0)
        throw new Error('injection-rules: rules must be a non-empty array');
    const seen = new Set();
    cached = doc.rules.map((r, i) => {
        const where = `injection-rules[${i}]`;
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
        return {
            id: r.id,
            category: typeof r.category === 'string' ? r.category : 'INJECTION',
            weight: r.weight,
            regex,
        };
    });
    logger_1.logger.info({ ruleCount: cached.length }, 'Injection rules compiled');
    return cached;
}
function resetInjectionRulesCache() {
    cached = null;
}
function getInjectionThresholds() {
    const policy = (0, config_loader_1.loadConfig)().policy;
    const pi = policy?.promptInjection || {};
    return {
        warnThreshold: typeof pi.warnThreshold === 'number' ? pi.warnThreshold : 30,
        blockThreshold: typeof pi.blockThreshold === 'number' ? pi.blockThreshold : 70,
    };
}
/**
 * Score content for prompt-injection risk.
 * @param source "DIRECT" (user prompt) or "INDIRECT" (retrieved/tool content).
 */
function detectInjection(content, source = 'DIRECT') {
    const rules = initInjectionRules();
    const { warnThreshold, blockThreshold } = getInjectionThresholds();
    let score = 0;
    const findings = [];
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
    let recommendedAction = 'ALLOW';
    if (riskScore >= blockThreshold)
        recommendedAction = 'BLOCK';
    else if (riskScore >= warnThreshold)
        recommendedAction = 'WARN';
    return {
        matched: findings.length > 0,
        riskScore,
        warnThreshold,
        threshold: blockThreshold,
        recommendedAction,
        findings,
    };
}
//# sourceMappingURL=injection.detector.js.map