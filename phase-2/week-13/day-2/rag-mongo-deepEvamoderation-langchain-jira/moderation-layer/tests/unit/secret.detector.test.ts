import path from 'path';
import {
  detectSecrets,
  initSecretRules,
  resetSecretRulesCache,
} from '../../src/detectors/secret.detector';

/**
 * Phase 04 — secret detector unit tests.
 * Minimum rule coverage (§17.3): positive, negative, boundary, false-positive.
 */
describe('Phase 04 — secret detector', () => {
  const ORIGINAL_ENV = { ...process.env };

  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    process.env.CONFIG_DIR = path.resolve(__dirname, '../../config');
    resetSecretRulesCache();
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
    resetSecretRulesCache();
  });

  it('compiles the rule pack at startup', () => {
    const rs = initSecretRules(true);
    expect(rs.rules.length).toBeGreaterThan(0);
  });

  it('POSITIVE: api_key assignment -> SECRET-APIKEY-001 / API_KEY / BLOCK', () => {
    const findings = detectSecrets('api_key = demo-secret-value');
    expect(findings.length).toBeGreaterThan(0);
    const f = findings.find((x) => x.ruleId === 'SECRET-APIKEY-001');
    expect(f).toBeTruthy();
    expect(f?.category).toBe('API_KEY');
    expect(f?.recommendedAction).toBe('BLOCK');
  });

  it('POSITIVE: password assignment -> CREDENTIAL / BLOCK', () => {
    const findings = detectSecrets('password: hunter2xyz');
    const f = findings.find((x) => x.category === 'CREDENTIAL');
    expect(f?.recommendedAction).toBe('BLOCK');
  });

  it('POSITIVE: PEM private key header -> PRIVATE_KEY', () => {
    const findings = detectSecrets('-----BEGIN RSA PRIVATE KEY-----\nMIIE...');
    expect(findings.some((f) => f.category === 'PRIVATE_KEY')).toBe(true);
  });

  it('POSITIVE: AWS access key id', () => {
    const findings = detectSecrets('aws key AKIAIOSFODNN7EXAMPLE here');
    expect(findings.some((f) => f.ruleId === 'SECRET-AWS-001')).toBe(true);
  });

  it('FALSE-POSITIVE GUARD: the word "key" in a sentence does not match', () => {
    const findings = detectSecrets('I lost my house key yesterday near the door.');
    expect(findings).toHaveLength(0);
  });

  it('FALSE-POSITIVE GUARD: "the API key is important" (no assignment) does not match', () => {
    const findings = detectSecrets('Remember that the API key is important for access.');
    expect(findings).toHaveLength(0);
  });

  it('NEGATIVE: plain safe sentence -> no findings', () => {
    const findings = detectSecrets('Please summarize the approved product document.');
    expect(findings).toHaveLength(0);
  });

  it('SAFETY: findings never contain the raw secret value', () => {
    const secret = 'super-secret-value-123456';
    const findings = detectSecrets(`api_key = ${secret}`);
    const serialized = JSON.stringify(findings);
    expect(serialized).not.toContain(secret);
    expect(findings[0].safeMetadata).toEqual({ matchCount: 1 });
  });

  it('throws on invalid rule config (bad regex) — fail closed', () => {
    process.env.CONFIG_DIR = path.resolve(__dirname, 'fixtures-bad');
    process.env.SECRET_RULES_FILE = 'bad-secret-rules.yaml';
    resetSecretRulesCache();
    expect(() => initSecretRules(true)).toThrow();
  });
});
