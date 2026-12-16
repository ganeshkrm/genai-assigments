import fs from 'fs';
import path from 'path';
import yaml from 'js-yaml';
import Ajv, { ValidateFunction, ErrorObject } from 'ajv';
import { DecisionAction } from '../types/findings';
import { loadConfig } from '../utils/config-loader';
import { logger } from '../utils/logger';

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

const VALID_ACTIONS: DecisionAction[] = ['ALLOW', 'WARN', 'MASK', 'SAFE_RESPONSE', 'ESCALATE', 'BLOCK'];

interface PatternRule {
  id: string;
  description: string;
  regex: RegExp;
}

interface CodePolicy {
  action: DecisionAction;
  forbiddenPatterns: PatternRule[];
  dependencyAllowlist: string[];
  dependencyPatterns: RegExp[];
}

interface TextPolicy {
  action: DecisionAction;
  forbiddenPatterns: PatternRule[];
}

interface OutputSchemaPolicy {
  version: string;
  ajv: Ajv;
  schemas: Record<string, ValidateFunction>;
  code: CodePolicy;
  text: TextPolicy;
}

let cached: OutputSchemaPolicy | null = null;

function policyPath(): string {
  const dir = path.resolve(process.env.CONFIG_DIR || './config');
  return path.join(dir, process.env.OUTPUT_SCHEMA_POLICY_FILE || 'output-schema-policy.yaml');
}

function compilePatternRules(where: string, raw: unknown): PatternRule[] {
  if (!Array.isArray(raw)) throw new Error(`${where}: must be an array`);
  const seen = new Set<string>();
  return (raw as Record<string, unknown>[]).map((r, i) => {
    const id = typeof r.id === 'string' ? r.id : '';
    if (!id) throw new Error(`${where}[${i}]: missing id`);
    if (seen.has(id)) throw new Error(`${where}[${i}]: duplicate id ${id}`);
    seen.add(id);
    if (typeof r.pattern !== 'string') throw new Error(`${where}[${i}] (${id}): missing pattern`);
    let regex: RegExp;
    try {
      regex = new RegExp(r.pattern);
    } catch (err) {
      throw new Error(`${where}[${i}] (${id}): invalid regex: ${(err as Error).message}`);
    }
    return { id, description: typeof r.description === 'string' ? r.description : '', regex };
  });
}

/** Load + compile + validate the output-schema policy. Fails closed (§16). */
export function initOutputSchemaPolicy(force = false): OutputSchemaPolicy {
  if (cached && !force) return cached;
  const file = policyPath();
  const doc = yaml.load(fs.readFileSync(file, 'utf8')) as Record<string, unknown> | null;
  if (!doc || typeof doc !== 'object') throw new Error(`output-schema-policy: invalid file ${file}`);
  if (typeof doc.version !== 'string') throw new Error('output-schema-policy: missing version');

  // allErrors so a BLOCK lists every structural problem, not just the first.
  const ajv = new Ajv({ allErrors: true, strict: false });

  const schemas: Record<string, ValidateFunction> = {};
  const rawSchemas = (doc.schemas as Record<string, unknown>) || {};
  for (const [id, schema] of Object.entries(rawSchemas)) {
    try {
      schemas[id] = ajv.compile(schema as object);
    } catch (err) {
      throw new Error(`output-schema-policy.schemas.${id}: invalid JSON Schema: ${(err as Error).message}`);
    }
  }

  const rawCode = (doc.code as Record<string, unknown>) || {};
  const codeAction = (rawCode.action as DecisionAction) || 'BLOCK';
  if (!VALID_ACTIONS.includes(codeAction)) throw new Error('output-schema-policy.code: invalid action');
  const depPatterns = Array.isArray(rawCode.dependencyPatterns)
    ? (rawCode.dependencyPatterns as string[]).map((p, i) => {
        try {
          const re = new RegExp(p, 'g');
          if (re.source.indexOf('(') === -1)
            throw new Error('must contain a capture group');
          return re;
        } catch (err) {
          throw new Error(`output-schema-policy.code.dependencyPatterns[${i}]: ${(err as Error).message}`);
        }
      })
    : [];
  const code: CodePolicy = {
    action: codeAction,
    forbiddenPatterns: compilePatternRules('output-schema-policy.code.forbiddenPatterns', rawCode.forbiddenPatterns),
    dependencyAllowlist: Array.isArray(rawCode.dependencyAllowlist) ? (rawCode.dependencyAllowlist as string[]) : [],
    dependencyPatterns: depPatterns,
  };

  const rawText = (doc.text as Record<string, unknown>) || {};
  const textAction = (rawText.action as DecisionAction) || 'BLOCK';
  if (!VALID_ACTIONS.includes(textAction)) throw new Error('output-schema-policy.text: invalid action');
  const text: TextPolicy = {
    action: textAction,
    forbiddenPatterns: compilePatternRules('output-schema-policy.text.forbiddenPatterns', rawText.forbiddenPatterns),
  };

  cached = { version: doc.version, ajv, schemas, code, text };
  logger.info({ version: cached.version, schemas: Object.keys(schemas) }, 'Output-schema policy compiled');
  return cached;
}

export function resetOutputSchemaPolicyCache(): void {
  cached = null;
}

export type OutputContract = 'json' | 'code' | 'text';

export interface OutputValidationInput {
  contract: OutputContract;
  output: unknown;
  schemaId?: string | null;
  schema?: object | null;
}

export interface ValidationReason {
  type: string;
  [key: string]: unknown;
}

export interface OutputValidationResult {
  decision: DecisionAction;
  valid: boolean;
  reasons: ValidationReason[];
  /** "REGENERATE" when a structurally invalid output should be re-requested. */
  remediation: string | null;
  policyVersion: string | null;
  note?: string;
}

/** Map ajv errors to safe, structural reasons (no data values echoed). */
function mapAjvErrors(errors: ErrorObject[] | null | undefined): ValidationReason[] {
  if (!errors) return [];
  return errors.map((e) => ({
    type: 'SCHEMA_VIOLATION',
    path: e.instancePath || '/',
    keyword: e.keyword,
    message: e.message || 'invalid',
  }));
}

/** Normalize a module specifier to its package root (lodash/merge -> lodash). */
function packageRoot(spec: string): string {
  if (spec.startsWith('node:')) return spec.slice(5).split('/')[0];
  if (spec.startsWith('@')) {
    const parts = spec.split('/');
    return parts.slice(0, 2).join('/');
  }
  return spec.split('/')[0];
}

function isRelative(spec: string): boolean {
  return spec.startsWith('.') || spec.startsWith('/');
}

/**
 * Validate machine-consumed output structurally. Never executes code.
 */
export function validateOutputStructure(input: OutputValidationInput): OutputValidationResult {
  const policy = initOutputSchemaPolicy();
  const policyVersion = loadConfig().policyVersion;
  const base = { remediation: null as string | null, policyVersion };

  // --- JSON contract: real JSON Schema validation. ---
  if (input.contract === 'json') {
    let validate: ValidateFunction | null = null;
    if (typeof input.schemaId === 'string' && policy.schemas[input.schemaId]) {
      validate = policy.schemas[input.schemaId];
    } else if (input.schema && typeof input.schema === 'object') {
      try {
        validate = policy.ajv.compile(input.schema);
      } catch (err) {
        return {
          ...base,
          decision: 'BLOCK',
          valid: false,
          reasons: [{ type: 'INVALID_SCHEMA', message: (err as Error).message }],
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
    const reasons: ValidationReason[] = [];

    for (const rule of policy.code.forbiddenPatterns) {
      rule.regex.lastIndex = 0;
      if (rule.regex.test(codeStr)) {
        reasons.push({ type: 'FORBIDDEN_API', ruleId: rule.id, description: rule.description });
      }
    }

    const modules = new Set<string>();
    for (const re of policy.code.dependencyPatterns) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(codeStr)) !== null) {
        if (m.index === re.lastIndex) re.lastIndex++;
        if (m[1]) modules.add(m[1]);
      }
    }
    for (const spec of modules) {
      if (isRelative(spec)) continue;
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
    const reasons: ValidationReason[] = [];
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
