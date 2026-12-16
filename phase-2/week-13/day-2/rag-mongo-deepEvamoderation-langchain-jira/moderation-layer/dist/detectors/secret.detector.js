"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.initSecretRules = initSecretRules;
exports.resetSecretRulesCache = resetSecretRulesCache;
exports.detectSecrets = detectSecrets;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const js_yaml_1 = __importDefault(require("js-yaml"));
const logger_1 = require("../utils/logger");
const VALID_ACTIONS = [
    'ALLOW',
    'WARN',
    'MASK',
    'SAFE_RESPONSE',
    'ESCALATE',
    'BLOCK',
];
const VALID_SEVERITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
let cached = null;
function rulesFilePath() {
    const dir = path_1.default.resolve(process.env.CONFIG_DIR || './config');
    return path_1.default.join(dir, process.env.SECRET_RULES_FILE || 'secret-rules.yaml');
}
/**
 * Load + compile + validate secret rules. Throws on any invalid configuration
 * (§16). Call at startup to fail closed before serving traffic.
 */
function initSecretRules(force = false) {
    if (cached && !force)
        return cached;
    const file = rulesFilePath();
    const raw = fs_1.default.readFileSync(file, 'utf8');
    const doc = js_yaml_1.default.load(raw);
    if (!doc || typeof doc !== 'object') {
        throw new Error(`secret-rules: file did not parse to an object (${file})`);
    }
    if (typeof doc.version !== 'string') {
        throw new Error('secret-rules: missing string "version"');
    }
    if (!Array.isArray(doc.rules) || doc.rules.length === 0) {
        throw new Error('secret-rules: "rules" must be a non-empty array');
    }
    const settings = doc.settings || {};
    const maxScanLength = typeof settings.maxScanLength === 'number' && settings.maxScanLength > 0
        ? settings.maxScanLength
        : 100000;
    const seenIds = new Set();
    const compiled = doc.rules.map((r, i) => {
        const where = `secret-rules rule[${i}]`;
        if (typeof r.id !== 'string' || r.id.trim() === '')
            throw new Error(`${where}: missing "id"`);
        if (seenIds.has(r.id))
            throw new Error(`${where}: duplicate id "${r.id}"`);
        seenIds.add(r.id);
        if (typeof r.category !== 'string')
            throw new Error(`${where} (${r.id}): missing "category"`);
        if (typeof r.pattern !== 'string')
            throw new Error(`${where} (${r.id}): missing "pattern"`);
        if (!VALID_SEVERITIES.includes(r.severity))
            throw new Error(`${where} (${r.id}): invalid "severity"`);
        if (!VALID_ACTIONS.includes(r.action))
            throw new Error(`${where} (${r.id}): invalid "action"`);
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
            description: typeof r.description === 'string' ? r.description : '',
            regex,
        };
    });
    cached = { version: doc.version, maxScanLength, rules: compiled };
    logger_1.logger.info({ ruleCount: compiled.length, version: cached.version }, 'Secret rules compiled');
    return cached;
}
function resetSecretRulesCache() {
    cached = null;
}
/**
 * Scan content for secrets. Returns Findings with safeMetadata ONLY
 * (matchCount). The raw matched text is never included or returned.
 */
function detectSecrets(content) {
    const ruleSet = initSecretRules();
    const text = content.length > ruleSet.maxScanLength
        ? content.slice(0, ruleSet.maxScanLength)
        : content;
    const findings = [];
    for (const rule of ruleSet.rules) {
        // Reset lastIndex for global regex reuse.
        rule.regex.lastIndex = 0;
        const matches = text.match(rule.regex);
        const count = matches ? matches.length : 0;
        if (count > 0) {
            findings.push({
                control: 'SECRET',
                matched: true,
                category: rule.category,
                severity: rule.severity,
                confidence: 1.0,
                ruleId: rule.id,
                recommendedAction: rule.action,
                safeMetadata: { matchCount: count }, // NEVER the raw value
            });
        }
    }
    return findings;
}
//# sourceMappingURL=secret.detector.js.map