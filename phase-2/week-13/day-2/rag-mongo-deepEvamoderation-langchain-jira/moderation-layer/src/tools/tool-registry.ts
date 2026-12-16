import fs from 'fs';
import path from 'path';
import yaml from 'js-yaml';
import { logger } from '../utils/logger';

/**
 * Tool / agent registry (Phase 16, architecture §13).
 *
 * The allowlist of tools, operations, roles, risk and approval requirements is
 * loaded from a versioned policy file and validated at startup. "The LLM cannot
 * change these permissions." A tool that is not in the registry is unknown and
 * must be blocked.
 */

export type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
export const RISK_ORDER: Record<RiskLevel, number> = { LOW: 0, MEDIUM: 1, HIGH: 2, CRITICAL: 3 };

export interface ToolDefinition {
  name: string;
  allowedRoles: string[];
  allowedOperations: string[];
  risk: RiskLevel;
  approvalRequired: boolean;
  reversible: boolean;
  requiredParameters: string[];
  allowedRecipientDomains: string[] | null;
}

export interface ToolRegistry {
  version: string;
  riskApprovalThreshold: RiskLevel;
  tools: Record<string, ToolDefinition>;
}

const VALID_RISK: RiskLevel[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

let cached: ToolRegistry | null = null;

function policyPath(): string {
  const dir = path.resolve(process.env.CONFIG_DIR || './config');
  return path.join(dir, process.env.TOOL_POLICY_FILE || 'tool-policy.yaml');
}

export function initToolRegistry(force = false): ToolRegistry {
  if (cached && !force) return cached;
  const file = policyPath();
  const doc = yaml.load(fs.readFileSync(file, 'utf8')) as Record<string, unknown> | null;
  if (!doc || typeof doc !== 'object') throw new Error(`tool-policy: invalid file ${file}`);
  if (typeof doc.version !== 'string') throw new Error('tool-policy: missing version');
  if (!doc.tools || typeof doc.tools !== 'object') throw new Error('tool-policy: missing tools');

  const threshold = (typeof doc.riskApprovalThreshold === 'string' ? doc.riskApprovalThreshold : 'HIGH') as RiskLevel;
  if (!VALID_RISK.includes(threshold)) throw new Error('tool-policy: invalid riskApprovalThreshold');

  const tools: Record<string, ToolDefinition> = {};
  for (const [name, raw] of Object.entries(doc.tools as Record<string, Record<string, unknown>>)) {
    const where = `tool-policy.tools.${name}`;
    const risk = raw.risk as RiskLevel;
    if (!VALID_RISK.includes(risk)) throw new Error(`${where}: invalid risk`);
    if (!Array.isArray(raw.allowedRoles)) throw new Error(`${where}: allowedRoles must be an array`);
    if (!Array.isArray(raw.allowedOperations) || raw.allowedOperations.length === 0)
      throw new Error(`${where}: allowedOperations must be a non-empty array`);
    tools[name] = {
      name,
      allowedRoles: (raw.allowedRoles as unknown[]).map(String),
      allowedOperations: (raw.allowedOperations as unknown[]).map(String),
      risk,
      approvalRequired: raw.approvalRequired === true,
      reversible: raw.reversible !== false,
      requiredParameters: Array.isArray(raw.requiredParameters) ? (raw.requiredParameters as unknown[]).map(String) : [],
      allowedRecipientDomains: Array.isArray(raw.allowedRecipientDomains)
        ? (raw.allowedRecipientDomains as unknown[]).map(String)
        : null,
    };
  }

  cached = { version: doc.version, riskApprovalThreshold: threshold, tools };
  logger.info({ toolCount: Object.keys(tools).length }, 'Tool registry loaded');
  return cached;
}

export function resetToolRegistryCache(): void {
  cached = null;
}
