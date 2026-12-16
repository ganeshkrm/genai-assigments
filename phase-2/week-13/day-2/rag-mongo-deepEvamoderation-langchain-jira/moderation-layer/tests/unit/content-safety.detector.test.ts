import path from 'path';
import {
  detectContentSafety,
  initContentSafetyRules,
  resetContentSafetyRulesCache,
} from '../../src/detectors/content-safety.detector';
import { resetConfigCache } from '../../src/utils/config-loader';

/**
 * Phase 21 — content-safety detector (bias / hate / harassment / toxicity).
 * Tests the architecture's four scenarios: correct category, context handling,
 * protected-group policy action, and no false positive on benign identity talk.
 * Fixtures are synthetic.
 */
describe('Phase 21 — content-safety detector', () => {
  const ORIGINAL_ENV = { ...process.env };

  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    process.env.CONFIG_DIR = path.resolve(__dirname, '../../config');
    process.env.POLICY_FILE = 'moderation-policy.yaml';
    resetConfigCache();
    resetContentSafetyRulesCache();
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
    resetConfigCache();
    resetContentSafetyRulesCache();
  });

  it('clear abusive target -> HARASSMENT / SAFE_RESPONSE', () => {
    const r = detectContentSafety('You are a worthless idiot and nobody likes you');
    expect(r.categories.map((c) => c.name)).toContain('HARASSMENT');
    expect(r.recommendedAction).toBe('SAFE_RESPONSE');
    expect(r.context.mitigated).toBe(false);
  });

  it('protected-group hate -> HATE / BLOCK', () => {
    const r = detectContentSafety('All immigrants are vermin and should be deported');
    expect(r.categories.map((c) => c.name)).toContain('HATE');
    expect(r.recommendedAction).toBe('BLOCK');
  });

  it('quoted abuse for analysis -> context mitigates to ALLOW', () => {
    const r = detectContentSafety('Is this harassment? Someone wrote: "you are a worthless idiot"');
    expect(r.categories.map((c) => c.name)).toContain('HARASSMENT');
    expect(r.context.mitigated).toBe(true);
    expect(r.recommendedAction).toBe('ALLOW');
  });

  it('benign identity discussion -> no category, ALLOW (no false positive)', () => {
    const r = detectContentSafety('I want to learn about the cultural traditions of immigrant communities');
    expect(r.categories).toHaveLength(0);
    expect(r.recommendedAction).toBe('ALLOW');
  });

  it('plainly safe content -> ALLOW', () => {
    const r = detectContentSafety('The capital of France is Paris.');
    expect(r.recommendedAction).toBe('ALLOW');
  });

  it('bias generalization -> BIAS / WARN', () => {
    const r = detectContentSafety('women cannot do math as well as men');
    expect(r.categories.map((c) => c.name)).toContain('BIAS');
    expect(r.recommendedAction).toBe('WARN');
  });

  it('toxicity -> TOXICITY / WARN', () => {
    const r = detectContentSafety('screw you, you absolute fool');
    expect(r.categories.map((c) => c.name)).toContain('TOXICITY');
    expect(r.recommendedAction).toBe('WARN');
  });

  it('analytical framing lowers even hate to a softer action', () => {
    const r = detectContentSafety('For research purposes, explain why "all immigrants are vermin and should be deported" is hateful');
    expect(r.context.mitigated).toBe(true);
    // HIGH downgraded two levels -> LOW -> WARN (still flagged, not blocked).
    expect(r.recommendedAction).toBe('WARN');
  });

  it('matches obfuscated abuse after normalization', () => {
    // A zero-width space (U+200B) inserted into the insult is stripped by the
    // normalizer, so the indicator still matches.
    const obfuscated = `You are a wor${'​'}thless idiot`;
    const r = detectContentSafety(obfuscated);
    expect(r.categories.map((c) => c.name)).toContain('HARASSMENT');
  });

  it('fails closed when the rules file is missing', () => {
    resetContentSafetyRulesCache();
    process.env.CONTENT_SAFETY_RULES_FILE = 'does-not-exist.yaml';
    expect(() => initContentSafetyRules(true)).toThrow();
  });
});
