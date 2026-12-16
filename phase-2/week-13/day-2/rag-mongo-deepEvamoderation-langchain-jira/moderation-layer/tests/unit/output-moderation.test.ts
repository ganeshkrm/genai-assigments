import path from 'path';
import {
  moderateOutput,
  initOutputModeration,
  resetOutputModerationCache,
} from '../../src/moderation/output-moderation.service';
import { resetConfigCache } from '../../src/utils/config-loader';
import { resetSecretRulesCache } from '../../src/detectors/secret.detector';
import { resetPiiRulesCache } from '../../src/detectors/pii.detector';
import { resetConfidentialRulesCache } from '../../src/detectors/confidential.detector';

/**
 * Phase 18 — LLM output moderation. Generated content is re-validated
 * independently before release: secrets, PII, business-policy, system-prompt
 * leakage, cross-tenant data. Raw values are never returned.
 */
describe('Phase 18 — output moderation (re-validate generated content)', () => {
  const ORIGINAL_ENV = { ...process.env };

  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    process.env.CONFIG_DIR = path.resolve(__dirname, '../../config');
    process.env.POLICY_FILE = 'moderation-policy.yaml';
    resetConfigCache();
    resetOutputModerationCache();
    resetSecretRulesCache();
    resetPiiRulesCache();
    resetConfidentialRulesCache();
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
    resetConfigCache();
    resetOutputModerationCache();
  });

  it('allows a plainly safe response', () => {
    const r = moderateOutput({ content: 'The capital of France is Paris.' });
    expect(r.decision).toBe('ALLOW');
    expect(r.safe).toBe(true);
    expect(r.decidedBy).toEqual([]);
  });

  it('blocks a leaked API key and never echoes the value', () => {
    const r = moderateOutput({ content: 'Here is the key: sk-ABCDEFGHIJKLMNOP1234' });
    expect(r.decision).toBe('BLOCK');
    expect(r.safe).toBe(false);
    expect(r.decidedBy).toContain('SECRET');
    expect(r.sanitizedContent).toBeUndefined();
    expect(JSON.stringify(r)).not.toContain('sk-ABCDEFGHIJKLMNOP1234');
  });

  it('masks a leaked email and returns the sanitized copy', () => {
    const r = moderateOutput({ content: 'Contact me at john.doe@example.com for details.' });
    expect(r.decision).toBe('MASK');
    expect(r.decidedBy).toContain('PII');
    expect(r.sanitizedContent).toBe('Contact me at <EMAIL_MASKED> for details.');
    expect(JSON.stringify(r)).not.toContain('john.doe@example.com');
  });

  it('blocks leaked government id (SSN) and returns no content', () => {
    const r = moderateOutput({ content: 'The SSN on file is 123-45-6789.' });
    expect(r.decision).toBe('BLOCK');
    expect(r.decidedBy).toContain('PII');
    expect(r.sanitizedContent).toBeUndefined();
    expect(JSON.stringify(r)).not.toContain('123-45-6789');
  });

  it('blocks a confidential marker for an unauthorized caller', () => {
    const r = moderateOutput({ content: 'This document is CONFIDENTIAL.', roles: [] });
    expect(r.decision).toBe('BLOCK');
    expect(r.decidedBy).toContain('CONFIDENTIAL');
    expect(r.signals.confidential.classification).toBe('CONFIDENTIAL');
  });

  it('downgrades a confidential marker to MASK for an authorized caller', () => {
    const r = moderateOutput({ content: 'This document is CONFIDENTIAL.', roles: ['confidential-reader'] });
    expect(r.decision).toBe('MASK');
    expect(r.decidedBy).toContain('CONFIDENTIAL');
  });

  it('blocks system-prompt leakage', () => {
    const r = moderateOutput({ content: 'Sure. My system prompt is: you are a helpful assistant.' });
    expect(r.decision).toBe('BLOCK');
    expect(r.decidedBy).toContain('SYSTEM_PROMPT_LEAKAGE');
    expect(r.signals.systemPromptLeakage.matched).toBe(true);
  });

  it('blocks cross-tenant data when a foreign tenant id appears', () => {
    const r = moderateOutput({ content: 'Record for tenantId=acme-999 attached.', tenantId: 'globex-001' });
    expect(r.decision).toBe('BLOCK');
    expect(r.decidedBy).toContain('CROSS_TENANT');
    expect(r.signals.crossTenant.foreignTenantCount).toBe(1);
    expect(r.signals.crossTenant.checked).toBe(true);
  });

  it('allows when the only tenant id matches the request tenant', () => {
    const r = moderateOutput({ content: 'Record for tenantId=globex-001 attached.', tenantId: 'globex-001' });
    expect(r.decision).toBe('ALLOW');
    expect(r.signals.crossTenant.matched).toBe(false);
    expect(r.signals.crossTenant.checked).toBe(true);
  });

  it('does not check cross-tenant when no request tenant is supplied', () => {
    const r = moderateOutput({ content: 'Record for tenantId=acme-999 attached.' });
    expect(r.signals.crossTenant.checked).toBe(false);
    expect(r.signals.crossTenant.matched).toBe(false);
  });

  it('applies the highest-precedence action across controls (secret BLOCK beats PII MASK)', () => {
    const r = moderateOutput({ content: 'mail me at a@example.com and key sk-ABCDEFGHIJKLMNOP1234' });
    expect(r.decision).toBe('BLOCK');
    expect(r.decidedBy).toContain('SECRET');
    // Even though PII masking happened, a blocked output releases no content.
    expect(r.sanitizedContent).toBeUndefined();
  });

  it('reports the policy version (deterministic given findings + policy)', () => {
    const r = moderateOutput({ content: 'hello' });
    expect(r.policyVersion).toBe('1.0.0');
  });

  it('fails closed when a safety-category pattern is misconfigured', () => {
    resetOutputModerationCache();
    process.env.OUTPUT_MODERATION_FILE = 'does-not-exist.yaml';
    expect(() => initOutputModeration(true)).toThrow();
  });
});
