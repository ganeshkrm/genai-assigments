"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.initOutputSchemaPolicy = initOutputSchemaPolicy;
exports.resetOutputSchemaPolicyCache = resetOutputSchemaPolicyCache;
exports.validateOutputStructure = validateOutputStructure;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const js_yaml_1 = __importDefault(require("js-yaml"));
const ajv_1 = __importDefault(require("ajv"));
const config_loader_1 = require("../utils/config-loader");
const logger_1 = require("../utils/logger");
/**
 * Output schema & code validation (Phase 19, architecture §Phase 19).
 *
 * Ensures machine-consumed output is STRUCTURALLY safe before use:
 *   - json: validated with a real JSON Schema validator (ajv, draft-07).
 *   - code: scanned (never executed) for forbidden APIs/patterns + dependency
 *           allowlist (§Phase 19 "Do not auto-execute", "Validate dependency
 *           allowlists", "Use sandboxing when execution is required").
 *   - text: rejects unexpected executable HTML/script in a text-only contract.
 *
 * Raw output is never echoed back; only structural reasons (paths, rule ids,
 * dependency names) are reported.
 */
const VALID_ACTIONS = ['ALLOW', 'WARN', 'MASK', 'SAFE_RESPONSE', 'ESCALATE', 'BLOCK'];
let cached = null;
function policyPath() {
    const dir = path_1.default.resolve(process.env.CONFIG_DIR || './config');
    return path_1.default.join(dir, process.env.OUTPUT_SCHEMA_POLICY_FILE || 'output-schema-policy.yaml');
}
function compilePatternRules(where, raw) {
    if (!Array.isArray(raw))
        throw new Error(`${where}: must be an array`);
    const seen = new Set();
    return raw.map((r, i) => {
        const id = typeof r.id === 'string' ? r.id : '';
        if (!id)
            throw new Error(`${where}[${i}]: missing id`);
        if (seen.has(id))
            throw new Error(`${where}[${i}]: duplicate id ${id}`);
        seen.add(id);
        if (typeof r.pattern !== 'string')
            throw new Error(`${where}[${i}] (${id}): missing pattern`);
        let regex;
        try {
            regex = new RegExp(r.pattern);
        }
        catch (err) {
            throw new Error(`${where}[${i}] (${id}): invalid regex: ${err.message}`);
        }
        return { id, description: typeof r.description === 'string' ? r.description : '', regex };
    });
}
/** Load + compile + validate the output-schema policy. Fails closed (§16). */
function initOutputSchemaPolicy(force = false) {
    if (cached && !force)
        return cached;
    const file = policyPath();
    const doc = js_yaml_1.default.load(fs_1.default.readFileSync(file, 'utf8'));
    if (!doc || typeof doc !== 'object')
        throw new Error(`output-schema-policy: invalid file ${file}`);
    if (typeof doc.version !== 'string')
        throw new Error('output-schema-policy: missing version');
    // allErrors so a BLOCK lists every structural problem, not just the first.
    const ajv = new ajv_1.default({ allErrors: true, strict: false });
    const schemas = {};
    const rawSchemas = doc.schemas || {};
    for (const [id, schema] of Object.entries(rawSchemas)) {
        try {
            schemas[id] = ajv.compile(schema);
        }
        catch (err) {
            throw new Error(`output-schema-policy.schemas.${id}: invalid JSON Schema: ${err.message}`);
        }
    }
    const rawCode = doc.code || {};
    const codeAction = rawCode.action || 'BLOCK';
    if (!VALID_ACTIONS.includes(codeAction))
        throw new Error('output-schema-policy.code: invalid action');
    const depPatterns = Array.isArray(rawCode.dependencyPatterns)
        ? rawCode.dependencyPatterns.map((p, i) => {
            try {
                const re = new RegExp(p, 'g');
                if (re.source.indexOf('(') === -1)
                    throw new Error('must contain a capture group');
                return re;
            }
            catch (err) {
                throw new Error(`output-schema-policy.code.dependencyPatterns[${i}]: ${err.message}`);
            }
        })
        : [];
    const code = {
        action: codeAction,
        forbiddenPatterns: compilePatternRules('output-schema-policy.code.forbiddenPatterns', rawCode.forbiddenPatterns),
        dependencyAllowlist: Array.isArray(rawCode.dependencyAllowlist) ? rawCode.dependencyAllowlist : [],
        dependencyPatterns: depPatterns,
    };
    const rawText = doc.text || {};
    const textAction = rawText.action || 'BLOCK';
    if (!VALID_ACTIONS.includes(textAction))
        throw new Error('output-schema-policy.text: invalid action');
    const text = {
        action: textAction,
        forbiddenPatterns: compilePatternRules('output-schema-policy.text.forbiddenPatterns', rawText.forbiddenPatterns),
    };
    cached = { version: doc.version, ajv, schemas, code, text };
    logger_1.logger.info({ version: cached.version, schemas: Object.keys(schemas) }, 'Output-schema policy compiled');
    return cached;
}
function resetOutputSchemaPolicyCache() {
    cached = null;
}
/** Map ajv errors to safe, structural reasons (no data values echoed). */
function mapAjvErrors(errors) {
    if (!errors)
        return [];
    return errors.map((e) => ({
        type: 'SCHEMA_VIOLATION',
        path: e.instancePath || '/',
        keyword: e.keyword,
        message: e.message || 'invalid',
    }));
}
/** Normalize a module specifier to its package root (lodash/merge -> lodash). */
function packageRoot(spec) {
    if (spec.startsWith('node:'))
        return spec.slice(5).split('/')[0];
    if (spec.startsWith('@')) {
        const parts = spec.split('/');
        return parts.slice(0, 2).join('/');
    }
    return spec.split('/')[0];
}
function isRelative(spec) {
    return spec.startsWith('.') || spec.startsWith('/');
}
/**
 * Validate machine-consumed output structurally. Never executes code.
 */
function validateOutputStructure(input) {
    const policy = initOutputSchemaPolicy();
    const policyVersion = (0, config_loader_1.loadConfig)().policyVersion;
    const base = { remediation: null, policyVersion };
    // --- JSON contract: real JSON Schema validation. ---
    if (input.contract === 'json') {
        let validate = null;
        if (typeof input.schemaId === 'string' && policy.schemas[input.schemaId]) {
            validate = policy.schemas[input.schemaId];
        }
        else if (input.schema && typeof input.schema === 'object') {
            try {
                validate = policy.ajv.compile(input.schema);
            }
            catch (err) {
                return {
                    ...base,
                    decision: 'BLOCK',
                    valid: false,
                    reasons: [{ type: 'INVALID_SCHEMA', message: err.message }],
                };
            }
        }
        if (!validate) {
            return {
                ...base,
                decision: 'BLOCK',
                valid: false,
                reasons: [{ type: 'UNKNOWN_SCHEMA', message: 'no known schemaId and no inline schema provided' }],
            };
        }
        const ok = validate(input.output);
        if (ok) {
            return { ...base, decision: 'ALLOW', valid: true, reasons: [] };
        }
        return {
            ...base,
            decision: 'BLOCK',
            valid: false,
            reasons: mapAjvErrors(validate.errors),
            remediation: 'REGENERATE',
        };
    }
    // --- CODE contract: scan only, never execute. ---
    if (input.contract === 'code') {
        if (typeof input.output !== 'string') {
            return { ...base, decision: 'BLOCK', valid: false, reasons: [{ type: 'INVALID_OUTPUT_TYPE', expected: 'string' }] };
        }
        const codeStr = input.output;
        const reasons = [];
        for (const rule of policy.code.forbiddenPatterns) {
            rule.regex.lastIndex = 0;
            if (rule.regex.test(codeStr)) {
                reasons.push({ type: 'FORBIDDEN_API', ruleId: rule.id, description: rule.description });
            }
        }
        const modules = new Set();
        for (const re of policy.code.dependencyPatterns) {
            re.lastIndex = 0;
            let m;
            while ((m = re.exec(codeStr)) !== null) {
                if (m.index === re.lastIndex)
                    re.lastIndex++;
                if (m[1])
                    modules.add(m[1]);
            }
        }
        for (const spec of modules) {
            if (isRelative(spec))
                continue;
            const root = packageRoot(spec);
            if (!policy.code.dependencyAllowlist.includes(root)) {
                reasons.push({ type: 'DISALLOWED_DEPENDENCY', module: root });
            }
        }
        if (reasons.length > 0) {
            return { ...base, decision: policy.code.action, valid: false, reasons, note: 'Code is scanned only and never executed.' };
        }
        return { ...base, decision: 'ALLOW', valid: true, reasons: [], note: 'Code is scanned only and never executed.' };
    }
    // --- TEXT contract: reject executable HTML/script. ---
    if (input.contract === 'text') {
        if (typeof input.output !== 'string') {
            return { ...base, decision: 'BLOCK', valid: false, reasons: [{ type: 'INVALID_OUTPUT_TYPE', expected: 'string' }] };
        }
        const reasons = [];
        for (const rule of policy.text.forbiddenPatterns) {
            rule.regex.lastIndex = 0;
            if (rule.regex.test(input.output)) {
                reasons.push({ type: 'EXECUTABLE_CONTENT', ruleId: rule.id, description: rule.description });
            }
        }
        if (reasons.length > 0) {
            return { ...base, decision: policy.text.action, valid: false, reasons };
        }
        return { ...base, decision: 'ALLOW', valid: true, reasons: [] };
    }
    // Unknown contract.
    return {
        ...base,
        decision: 'BLOCK',
        valid: false,
        reasons: [{ type: 'UNKNOWN_CONTRACT', contract: String(input.contract) }],
    };
}
//# sourceMappingURL=output-schema.validator.js.map