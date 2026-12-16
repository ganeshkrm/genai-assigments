"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.loadConfig = loadConfig;
exports.resetConfigCache = resetConfigCache;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const js_yaml_1 = __importDefault(require("js-yaml"));
const logger_1 = require("./logger");
/**
 * Required config files for the CURRENT phase. As later phases add their own
 * rule packs (pii-rules.yaml, secret-rules.yaml, ...) they are appended here so
 * that /ready genuinely reflects whether the security configuration loaded.
 */
const REQUIRED_CONFIG_FILES = () => {
    const policyFile = process.env.POLICY_FILE || 'moderation-policy.yaml';
    // Security rule packs added as phases introduce them. A missing/broken
    // required file keeps /ready from reporting READY (principle #6, §16).
    const secretRulesFile = process.env.SECRET_RULES_FILE || 'secret-rules.yaml'; // Phase 04
    const tokenPolicyFile = process.env.TOKEN_POLICY_FILE || 'token-policy.yaml'; // Phase 06
    const filePolicyFile = process.env.FILE_POLICY_FILE || 'file-policy.yaml'; // Phase 07
    const piiRulesFile = process.env.PII_RULES_FILE || 'pii-rules.yaml'; // Phase 08
    const confRulesFile = process.env.CONFIDENTIAL_RULES_FILE || 'confidential-rules.yaml'; // Phase 09
    const injectionRulesFile = process.env.INJECTION_RULES_FILE || 'injection-rules.yaml'; // Phase 10
    const jailbreakRulesFile = process.env.JAILBREAK_RULES_FILE || 'jailbreak-rules.yaml'; // Phase 11
    const ragPolicyFile = process.env.RAG_POLICY_FILE || 'rag-policy.yaml'; // Phase 13
    const toolPolicyFile = process.env.TOOL_POLICY_FILE || 'tool-policy.yaml'; // Phase 16
    const outputModerationFile = process.env.OUTPUT_MODERATION_FILE || 'output-moderation.yaml'; // Phase 18
    const outputSchemaPolicyFile = process.env.OUTPUT_SCHEMA_POLICY_FILE || 'output-schema-policy.yaml'; // Phase 19
    const contentSafetyRulesFile = process.env.CONTENT_SAFETY_RULES_FILE || 'content-safety-rules.yaml'; // Phase 21
    return [
        policyFile,
        secretRulesFile,
        tokenPolicyFile,
        filePolicyFile,
        piiRulesFile,
        confRulesFile,
        injectionRulesFile,
        jailbreakRulesFile,
        ragPolicyFile,
        toolPolicyFile,
        outputModerationFile,
        outputSchemaPolicyFile,
        contentSafetyRulesFile,
    ];
};
let cached = null;
function loadConfig(force = false) {
    if (cached && !force)
        return cached;
    const configDir = path_1.default.resolve(process.env.CONFIG_DIR || './config');
    const errors = [];
    let policy = null;
    let policyVersion = null;
    const policyFile = process.env.POLICY_FILE || 'moderation-policy.yaml';
    for (const file of REQUIRED_CONFIG_FILES()) {
        const full = path_1.default.join(configDir, file);
        if (!fs_1.default.existsSync(full)) {
            errors.push(`Missing required config file: ${file}`);
            continue;
        }
        let parsed;
        try {
            const raw = fs_1.default.readFileSync(full, 'utf8');
            parsed = js_yaml_1.default.load(raw);
        }
        catch (err) {
            errors.push(`Failed to parse config file ${file}: ${err.message}`);
            continue;
        }
        if (parsed === null || typeof parsed !== 'object') {
            errors.push(`Config file ${file} did not parse to an object`);
            continue;
        }
        if (file === policyFile) {
            const obj = parsed;
            if (typeof obj.version !== 'string' || obj.version.trim() === '') {
                errors.push(`Policy file ${file} is missing a string "version"`);
                continue;
            }
            policy = obj;
            policyVersion = obj.version;
        }
    }
    const ready = errors.length === 0 && policyVersion !== null;
    if (!ready) {
        for (const e of errors) {
            logger_1.logger.error({ configError: e }, 'Configuration validation error');
        }
    }
    else {
        logger_1.logger.info({ policyVersion, configDir }, 'Configuration validated and loaded');
    }
    cached = { ready, policyVersion, policy, errors, configDir };
    return cached;
}
function resetConfigCache() {
    cached = null;
}
//# sourceMappingURL=config-loader.js.map