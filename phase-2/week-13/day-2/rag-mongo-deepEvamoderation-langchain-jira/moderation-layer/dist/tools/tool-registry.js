"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.RISK_ORDER = void 0;
exports.initToolRegistry = initToolRegistry;
exports.resetToolRegistryCache = resetToolRegistryCache;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const js_yaml_1 = __importDefault(require("js-yaml"));
const logger_1 = require("../utils/logger");
exports.RISK_ORDER = { LOW: 0, MEDIUM: 1, HIGH: 2, CRITICAL: 3 };
const VALID_RISK = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
let cached = null;
function policyPath() {
    const dir = path_1.default.resolve(process.env.CONFIG_DIR || './config');
    return path_1.default.join(dir, process.env.TOOL_POLICY_FILE || 'tool-policy.yaml');
}
function initToolRegistry(force = false) {
    if (cached && !force)
        return cached;
    const file = policyPath();
    const doc = js_yaml_1.default.load(fs_1.default.readFileSync(file, 'utf8'));
    if (!doc || typeof doc !== 'object')
        throw new Error(`tool-policy: invalid file ${file}`);
    if (typeof doc.version !== 'string')
        throw new Error('tool-policy: missing version');
    if (!doc.tools || typeof doc.tools !== 'object')
        throw new Error('tool-policy: missing tools');
    const threshold = (typeof doc.riskApprovalThreshold === 'string' ? doc.riskApprovalThreshold : 'HIGH');
    if (!VALID_RISK.includes(threshold))
        throw new Error('tool-policy: invalid riskApprovalThreshold');
    const tools = {};
    for (const [name, raw] of Object.entries(doc.tools)) {
        const where = `tool-policy.tools.${name}`;
        const risk = raw.risk;
        if (!VALID_RISK.includes(risk))
            throw new Error(`${where}: invalid risk`);
        if (!Array.isArray(raw.allowedRoles))
            throw new Error(`${where}: allowedRoles must be an array`);
        if (!Array.isArray(raw.allowedOperations) || raw.allowedOperations.length === 0)
            throw new Error(`${where}: allowedOperations must be a non-empty array`);
        tools[name] = {
            name,
            allowedRoles: raw.allowedRoles.map(String),
            allowedOperations: raw.allowedOperations.map(String),
            risk,
            approvalRequired: raw.approvalRequired === true,
            reversible: raw.reversible !== false,
            requiredParameters: Array.isArray(raw.requiredParameters) ? raw.requiredParameters.map(String) : [],
            allowedRecipientDomains: Array.isArray(raw.allowedRecipientDomains)
                ? raw.allowedRecipientDomains.map(String)
                : null,
        };
    }
    cached = { version: doc.version, riskApprovalThreshold: threshold, tools };
    logger_1.logger.info({ toolCount: Object.keys(tools).length }, 'Tool registry loaded');
    return cached;
}
function resetToolRegistryCache() {
    cached = null;
}
//# sourceMappingURL=tool-registry.js.map