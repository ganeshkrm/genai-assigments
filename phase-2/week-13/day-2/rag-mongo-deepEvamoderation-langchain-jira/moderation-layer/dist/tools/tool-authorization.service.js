"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.resetActionReplayCache = resetActionReplayCache;
exports.validateToolAction = validateToolAction;
const tool_registry_1 = require("./tool-registry");
// In-memory replay guard. A production deployment would use a shared store with
// TTL; the interface is the same. Keyed by tool + actionId.
const seenActionIds = new Set();
function resetActionReplayCache() {
    seenActionIds.clear();
}
function extractDomain(recipient) {
    if (typeof recipient !== 'string')
        return null;
    const at = recipient.lastIndexOf('@');
    if (at < 0 || at === recipient.length - 1)
        return null;
    return recipient.slice(at + 1).toLowerCase();
}
function validateToolAction(input) {
    const registry = (0, tool_registry_1.initToolRegistry)();
    const reasons = [];
    const toolName = typeof input.tool === 'string' ? input.tool : '';
    const action = typeof input.action === 'string' ? input.action : '';
    const args = (input.arguments && typeof input.arguments === 'object' ? input.arguments : {});
    const userRoles = Array.isArray(input.user?.roles)
        ? input.user.roles.filter((r) => typeof r === 'string')
        : [];
    // 1) Tool allowlist — unknown tool is blocked outright.
    const tool = registry.tools[toolName];
    if (!tool) {
        return { decision: 'BLOCK', approvalRequired: false, reasons: ['UNKNOWN_TOOL'] };
    }
    // 2) Replay / idempotency protection (reject a replayed action id).
    if (typeof input.actionId === 'string' && input.actionId.length > 0) {
        const key = `${toolName}:${input.actionId}`;
        if (seenActionIds.has(key)) {
            return { decision: 'BLOCK', approvalRequired: false, reasons: ['REPLAYED_ACTION'] };
        }
        seenActionIds.add(key);
    }
    // 3) User authorization.
    if (!tool.allowedRoles.some((r) => userRoles.includes(r))) {
        reasons.push('USER_NOT_AUTHORIZED');
    }
    // 4) Operation allowlist.
    if (!tool.allowedOperations.includes(action)) {
        reasons.push('OPERATION_NOT_ALLOWED');
    }
    // 5) Parameter schema — required parameters must be present and non-empty.
    for (const p of tool.requiredParameters) {
        const v = args[p];
        if (v === undefined || v === null || v === '') {
            reasons.push('MISSING_PARAMETER');
            break;
        }
    }
    // 6) Target-resource constraint — recipient domain allowlist (parameter tampering).
    if (tool.allowedRecipientDomains && args.recipient !== undefined) {
        const domain = extractDomain(args.recipient);
        if (!domain || !tool.allowedRecipientDomains.includes(domain)) {
            reasons.push('PARAMETER_TAMPERING');
        }
    }
    // 7) Tenant ownership — the acting user must own the target resource.
    if (input.resource && typeof input.resource.tenantId === 'string') {
        if (!input.user?.tenantId || input.user.tenantId !== input.resource.tenantId) {
            reasons.push('TENANT_MISMATCH');
        }
    }
    // Any hard failure blocks the action.
    if (reasons.length > 0) {
        return { decision: 'BLOCK', approvalRequired: false, reasons };
    }
    // 8) Human-approval requirement — explicit flag, high risk, or irreversible.
    const highImpact = tool.approvalRequired ||
        tool_registry_1.RISK_ORDER[tool.risk] >= tool_registry_1.RISK_ORDER[registry.riskApprovalThreshold] ||
        !tool.reversible;
    if (highImpact) {
        return {
            decision: 'ESCALATE',
            approvalRequired: true,
            reviewReason: 'HIGH_IMPACT_ACTION',
            reasons: [],
        };
    }
    return { decision: 'ALLOW', approvalRequired: false, reasons: [] };
}
//# sourceMappingURL=tool-authorization.service.js.map