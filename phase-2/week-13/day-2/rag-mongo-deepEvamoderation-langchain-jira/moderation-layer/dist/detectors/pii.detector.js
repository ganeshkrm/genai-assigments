"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.initPiiRules = initPiiRules;
exports.resetPiiRulesCache = resetPiiRulesCache;
exports.luhnValid = luhnValid;
exports.detectPii = detectPii;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const js_yaml_1 = __importDefault(require("js-yaml"));
const logger_1 = require("../utils/logger");
const VALID_ACTIONS = ['ALLOW', 'WARN', 'MASK', 'SAFE_RESPONSE', 'ESCALATE', 'BLOCK'];
const VALID_SEVERITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
let cached = null;
function rulesPath() {
    const dir = path_1.default.resolve(process.env.CONFIG_DIR || './config');
    return path_1.default.join(dir, process.env.PII_RULES_FILE || 'pii-rules.yaml');
}
function initPiiRules(force = false) {
    if (cached && !force)
        return cached;
    const file = rulesPath();
    const doc = js_yaml_1.default.load(fs_1.default.readFileSync(file, 'utf8'));
    if (!doc || typeof doc !== 'object')
        throw new Error(`pii-rules: invalid file ${file}`);
    if (typeof doc.version !== 'string')
        throw new Error('pii-rules: missing version');
    if (!Array.isArray(doc.rules) || doc.rules.length === 0)
        throw new Error('pii-rules: rules must be a non-empty array');
    const seen = new Set();
    cached = doc.rules.map((r, i) => {
        const where = `pii-rules[${i}]`;
        if (typeof r.id !== 'string')
            throw new Error(`${where}: missing id`);
        if (seen.has(r.id))
            throw new Error(`${where}: duplicate id ${r.id}`);
        seen.add(r.id);
        if (typeof r.category !== 'string')
            throw new Error(`${where}: missing category`);
        if (typeof r.replacement !== 'string')
            throw new Error(`${where}: missing replacement`);
        if (typeof r.pattern !== 'string')
            throw new Error(`${where}: missing pattern`);
        if (!VALID_SEVERITIES.includes(r.severity))
            throw new Error(`${where}: invalid severity`);
        if (!VALID_ACTIONS.includes(r.action))
            throw new Error(`${where}: invalid action`);
        const flags = typeof r.flags === 'string' ? r.flags : 'g';
        let regex;
        try {
            regex = new RegExp(r.pattern, flags.includes('g') ? flags : `${flags}g`);
        }
        catch (err) {
            throw new Error(`${where} (${r.id}): invalid regex: ${err.message}`);
        }
        return {
            id: r.id,
            category: r.category,
            severity: r.severity,
            action: r.action,
            replacement: r.replacement,
            regex,
            luhn: r.luhn === true,
            priority: i,
        };
    });
    logger_1.logger.info({ ruleCount: cached.length }, 'PII rules compiled');
    return cached;
}
function resetPiiRulesCache() {
    cached = null;
}
/** Luhn checksum for payment-card validation. */
function luhnValid(digits) {
    const d = digits.replace(/\D/g, '');
    if (d.length < 13 || d.length > 19)
        return false;
    let sum = 0;
    let dbl = false;
    for (let i = d.length - 1; i >= 0; i--) {
        let n = d.charCodeAt(i) - 48;
        if (dbl) {
            n *= 2;
            if (n > 9)
                n -= 9;
        }
        sum += n;
        dbl = !dbl;
    }
    return sum % 10 === 0;
}
/** Find all PII matches with their positions (detection only). */
function detectPii(content) {
    const rules = initPiiRules();
    const matches = [];
    for (const rule of rules) {
        rule.regex.lastIndex = 0;
        let m;
        while ((m = rule.regex.exec(content)) !== null) {
            const text = m[0];
            if (m.index === rule.regex.lastIndex)
                rule.regex.lastIndex++; // avoid zero-width loop
            if (rule.luhn && !luhnValid(text))
                continue;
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
//# sourceMappingURL=pii.detector.js.map