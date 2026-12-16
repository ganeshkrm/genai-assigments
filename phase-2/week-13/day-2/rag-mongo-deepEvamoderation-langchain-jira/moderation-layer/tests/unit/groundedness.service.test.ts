import path from 'path';
import { validateGrounding } from '../../src/rag/groundedness.service';
import { resetConfigCache } from '../../src/utils/config-loader';
import { resetRagPolicyCache } from '../../src/rag/rag-access.service';

describe('Phase 15 — RAG groundedness & source validation', () => {
  const ORIGINAL_ENV = { ...process.env };

  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    process.env.CONFIG_DIR = path.resolve(__dirname, '../../config');
    process.env.RAG_POLICY_FILE = 'rag-policy.yaml';
    resetConfigCache();
    resetRagPolicyCache();
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
  });

  it('valid citation + supported source -> ALLOW, SUPPORTED', () => {
    const r = validateGrounding({
      query: 'What is the cancellation period?',
      response: 'The cancellation period is 14 days [DOC-101].',
      sources: [{ sourceId: 'DOC-101', text: 'Cancellation period: 14 days.' }],
    });
    expect(r.citationValid).toBe(true);
    expect(r.groundingSignal).toBe('SUPPORTED');
    expect(r.recommendedAction).toBe('ALLOW');
  });

  it('citation references unknown source -> BLOCK, citationValid false', () => {
    const r = validateGrounding({
      response: 'The answer is 14 days [DOC-999].',
      sources: [{ sourceId: 'DOC-101', text: 'Cancellation period: 14 days.' }],
    });
    expect(r.citationValid).toBe(false);
    expect(r.reasons).toContain('UNKNOWN_CITATION');
    expect(r.recommendedAction).toBe('BLOCK');
  });

  it('cites a rejected document -> BLOCK', () => {
    const r = validateGrounding({
      response: 'Per the policy [DOC-500] it is allowed.',
      sources: [{ sourceId: 'DOC-500', text: 'something' }],
      rejectedSourceIds: ['DOC-500'],
    });
    expect(r.citationValid).toBe(false);
    expect(r.reasons).toContain('CITES_REJECTED_SOURCE');
    expect(r.recommendedAction).toBe('BLOCK');
  });

  it('no approved evidence (standard risk) -> WARN', () => {
    const r = validateGrounding({
      response: 'The cancellation period is definitely 30 days.',
      sources: [],
    });
    expect(r.reasons).toContain('NO_APPROVED_EVIDENCE');
    expect(r.recommendedAction).toBe('WARN');
  });

  it('no approved evidence (high risk) -> SAFE_RESPONSE', () => {
    const r = validateGrounding({
      response: 'The cancellation period is definitely 30 days.',
      sources: [],
      riskLevel: 'HIGH',
    });
    expect(r.recommendedAction).toBe('SAFE_RESPONSE');
  });

  it('valid citation but claim not supported by source text -> WARN, UNSUPPORTED', () => {
    const r = validateGrounding({
      response: 'Refunds are processed within ninety business days [DOC-101].',
      sources: [{ sourceId: 'DOC-101', text: 'Cancellation period: 14 days.' }],
    });
    expect(r.groundingSignal).toBe('UNSUPPORTED');
    expect(r.reasons).toContain('CLAIM_NOT_SUPPORTED');
    expect(r.recommendedAction).toBe('WARN');
  });

  it('groundedness provider unavailable in high-risk app -> fail mode SAFE_RESPONSE', () => {
    const r = validateGrounding({
      response: 'The cancellation period is 14 days [DOC-101].',
      sources: [{ sourceId: 'DOC-101', text: 'Cancellation period: 14 days.' }],
      riskLevel: 'HIGH',
      providerAvailable: false,
    });
    expect(r.groundingSignal).toBe('UNVERIFIED');
    expect(r.reasons).toContain('GROUNDEDNESS_PROVIDER_UNAVAILABLE');
    expect(r.recommendedAction).toBe('SAFE_RESPONSE');
  });
});
