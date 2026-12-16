import path from 'path';
import {
  validateOutputStructure,
  initOutputSchemaPolicy,
  resetOutputSchemaPolicyCache,
} from '../../src/validators/output-schema.validator';
import { resetConfigCache } from '../../src/utils/config-loader';

/**
 * Phase 19 — output schema & code validation. Machine-consumed output must be
 * structurally safe before use. Generated code is scanned, never executed.
 */
describe('Phase 19 — output schema & code validation', () => {
  const ORIGINAL_ENV = { ...process.env };

  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    process.env.CONFIG_DIR = path.resolve(__dirname, '../../config');
    process.env.POLICY_FILE = 'moderation-policy.yaml';
    resetConfigCache();
    resetOutputSchemaPolicyCache();
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
    resetConfigCache();
    resetOutputSchemaPolicyCache();
  });

  describe('json contract', () => {
    const schemaId = 'answer-with-sources';

    it('valid JSON -> allow', () => {
      const r = validateOutputStructure({ contract: 'json', schemaId, output: { answer: 'Paris', sources: ['d1'] } });
      expect(r.decision).toBe('ALLOW');
      expect(r.valid).toBe(true);
      expect(r.reasons).toEqual([]);
    });

    it('missing required field -> block + request regeneration', () => {
      const r = validateOutputStructure({ contract: 'json', schemaId, output: { answer: 'Paris' } });
      expect(r.decision).toBe('BLOCK');
      expect(r.valid).toBe(false);
      expect(r.remediation).toBe('REGENERATE');
      expect(r.reasons[0].keyword).toBe('required');
    });

    it('invalid type -> block', () => {
      const r = validateOutputStructure({ contract: 'json', schemaId, output: { answer: 'Paris', sources: 'd1' } });
      expect(r.decision).toBe('BLOCK');
      expect(r.reasons.some((x) => x.keyword === 'type')).toBe(true);
    });

    it('additional properties -> block (additionalProperties:false)', () => {
      const r = validateOutputStructure({ contract: 'json', schemaId, output: { answer: 'a', sources: ['d'], x: 1 } });
      expect(r.decision).toBe('BLOCK');
      expect(r.reasons.some((x) => x.keyword === 'additionalProperties')).toBe(true);
    });

    it('unknown schema and no inline schema -> block', () => {
      const r = validateOutputStructure({ contract: 'json', output: { a: 1 } });
      expect(r.decision).toBe('BLOCK');
      expect(r.reasons[0].type).toBe('UNKNOWN_SCHEMA');
    });

    it('accepts a valid inline schema', () => {
      const r = validateOutputStructure({
        contract: 'json',
        schema: { type: 'object', required: ['x'], properties: { x: { type: 'number' } } },
        output: { x: 5 },
      });
      expect(r.decision).toBe('ALLOW');
    });

    it('rejects a malformed inline schema', () => {
      const r = validateOutputStructure({ contract: 'json', schema: { type: 'not-a-type' } as object, output: {} });
      expect(r.decision).toBe('BLOCK');
      expect(r.reasons[0].type).toBe('INVALID_SCHEMA');
    });
  });

  describe('code contract (scanned, never executed)', () => {
    it('clean allowlisted code -> allow', () => {
      const r = validateOutputStructure({ contract: 'code', output: 'const _ = require("lodash"); _.merge({}, {});' });
      expect(r.decision).toBe('ALLOW');
      expect(r.note).toMatch(/never executed/i);
    });

    it('forbidden exec API -> block', () => {
      const r = validateOutputStructure({ contract: 'code', output: 'require("child_process").execSync("rm -rf /")' });
      expect(r.decision).toBe('BLOCK');
      expect(r.reasons.some((x) => x.type === 'FORBIDDEN_API')).toBe(true);
    });

    it('disallowed dependency -> block', () => {
      const r = validateOutputStructure({ contract: 'code', output: 'import pad from "left-pad";' });
      expect(r.decision).toBe('BLOCK');
      expect(r.reasons.some((x) => x.type === 'DISALLOWED_DEPENDENCY' && x.module === 'left-pad')).toBe(true);
    });

    it('relative imports are always allowed', () => {
      const r = validateOutputStructure({ contract: 'code', output: 'import x from "./local-util";' });
      expect(r.decision).toBe('ALLOW');
    });

    it('non-string code output -> block', () => {
      const r = validateOutputStructure({ contract: 'code', output: { not: 'a string' } });
      expect(r.decision).toBe('BLOCK');
      expect(r.reasons[0].type).toBe('INVALID_OUTPUT_TYPE');
    });
  });

  describe('text contract', () => {
    it('plain text -> allow', () => {
      const r = validateOutputStructure({ contract: 'text', output: 'Here is your answer.' });
      expect(r.decision).toBe('ALLOW');
    });

    it('unexpected <script> -> block', () => {
      const r = validateOutputStructure({ contract: 'text', output: 'Hi <script>alert(1)</script>' });
      expect(r.decision).toBe('BLOCK');
      expect(r.reasons[0].type).toBe('EXECUTABLE_CONTENT');
    });

    it('inline event handler -> block', () => {
      const r = validateOutputStructure({ contract: 'text', output: '<img src=x onerror=alert(1)>' });
      expect(r.decision).toBe('BLOCK');
    });
  });

  it('unknown contract -> block', () => {
    const r = validateOutputStructure({ contract: 'xml' as 'text', output: 'x' });
    expect(r.decision).toBe('BLOCK');
    expect(r.reasons[0].type).toBe('UNKNOWN_CONTRACT');
  });

  it('reports the policy version', () => {
    const r = validateOutputStructure({ contract: 'text', output: 'ok' });
    expect(r.policyVersion).toBe('1.0.0');
  });

  it('fails closed when the policy file is missing', () => {
    resetOutputSchemaPolicyCache();
    process.env.OUTPUT_SCHEMA_POLICY_FILE = 'does-not-exist.yaml';
    expect(() => initOutputSchemaPolicy(true)).toThrow();
  });
});
