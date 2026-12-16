import fs from 'fs';
import path from 'path';
import yaml from 'js-yaml';
import { logger } from './logger';

/**
 * Configuration / policy loader with STARTUP VALIDATION.
 *
 * Architecture requirements honoured here:
 *  - §4 externalized configuration (rules/thresholds outside detector code)
 *  - Principle #5 "Externalized configuration"
 *  - Principle #6 "Fail safely" — if a required security config is missing or
 *    unparseable, we DO NOT silently continue. We mark config as not-ready.
 *  - §16 "Reject invalid rule configuration at startup. Do not silently skip a
 *    broken security rule."
 *  - Phase 01 done criteria: "configuration is validated, and no security
 *    configuration is silently ignored."
 */

export interface ModerationPolicy {
  version: string;
  [key: string]: unknown;
}

export interface LoadedConfig {
  ready: boolean;
  policyVersion: string | null;
  policy: ModerationPolicy | null;
  errors: string[];
  configDir: string;
}

/**
 * Required config files for the CURRENT phase. As later phases add their own
 * rule packs (pii-rules.yaml, secret-rules.yaml, ...) they are appended here so
 * that /ready genuinely reflects whether the security configuration loaded.
 */
const REQUIRED_CONFIG_FILES = (): string[] => {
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

let cached: LoadedConfig | null = null;

export function loadConfig(force = false): LoadedConfig {
  if (cached && !force) return cached;

  const configDir = path.resolve(process.env.CONFIG_DIR || './config');
  const errors: string[] = [];
  let policy: ModerationPolicy | null = null;
  let policyVersion: string | null = null;

  const policyFile = process.env.POLICY_FILE || 'moderation-policy.yaml';

  for (const file of REQUIRED_CONFIG_FILES()) {
    const full = path.join(configDir, file);
    if (!fs.existsSync(full)) {
      errors.push(`Missing required config file: ${file}`);
      continue;
    }
    let parsed: unknown;
    try {
      const raw = fs.readFileSync(full, 'utf8');
      parsed = yaml.load(raw);
    } catch (err) {
      errors.push(
        `Failed to parse config file ${file}: ${(err as Error).message}`
      );
      continue;
    }

    if (parsed === null || typeof parsed !== 'object') {
      errors.push(`Config file ${file} did not parse to an object`);
      continue;
    }

    if (file === policyFile) {
      const obj = parsed as Record<string, unknown>;
      if (typeof obj.version !== 'string' || obj.version.trim() === '') {
        errors.push(`Policy file ${file} is missing a string "version"`);
        continue;
      }
      policy = obj as ModerationPolicy;
      policyVersion = obj.version as string;
    }
  }

  const ready = errors.length === 0 && policyVersion !== null;

  if (!ready) {
    for (const e of errors) {
      logger.error({ configError: e }, 'Configuration validation error');
    }
  } else {
    logger.info(
      { policyVersion, configDir },
      'Configuration validated and loaded'
    );
  }

  cached = { ready, policyVersion, policy, errors, configDir };
  return cached;
}

export function resetConfigCache(): void {
  cached = null;
}
