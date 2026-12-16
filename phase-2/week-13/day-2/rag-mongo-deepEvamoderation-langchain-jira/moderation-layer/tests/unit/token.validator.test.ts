import path from 'path';
import {
  countTokens,
  validateTokens,
  loadTokenPolicy,
  resetTokenPolicyCache,
} from '../../src/validators/token.validator';
import { withTimeout, TimeoutError } from '../../src/utils/timeout';

describe('Phase 06 — token validator', () => {
  const ORIGINAL_ENV = { ...process.env };

  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    process.env.CONFIG_DIR = path.resolve(__dirname, '../../config');
    resetTokenPolicyCache();
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
    resetTokenPolicyCache();
  });

  it('counts tokens deterministically (chars/charsPerToken)', () => {
    const policy = loadTokenPolicy(true);
    const content = 'a'.repeat(40);
    expect(countTokens(content, policy)).toBe(Math.ceil(40 / policy.charsPerToken));
  });

  it('below limit -> valid ALLOW', () => {
    process.env.TOKEN_MAX_INPUT = '100';
    resetTokenPolicyCache();
    const r = validateTokens('short text');
    expect(r.valid).toBe(true);
    expect(r.recommendedAction).toBe('ALLOW');
  });

  it('exactly at boundary (inclusive) -> valid ALLOW', () => {
    // charsPerToken=4 default; 40 chars = 10 tokens; set max=10.
    process.env.TOKEN_MAX_INPUT = '10';
    resetTokenPolicyCache();
    const r = validateTokens('a'.repeat(40));
    expect(r.tokenCount).toBe(10);
    expect(r.valid).toBe(true);
  });

  it('above limit -> invalid BLOCK', () => {
    process.env.TOKEN_MAX_INPUT = '10';
    resetTokenPolicyCache();
    const r = validateTokens('a'.repeat(44)); // 11 tokens
    expect(r.tokenCount).toBe(11);
    expect(r.valid).toBe(false);
    expect(r.recommendedAction).toBe('BLOCK');
  });
});

describe('Phase 06 — timeout util', () => {
  it('resolves when the operation completes in time', async () => {
    const result = await withTimeout(Promise.resolve('ok'), 1000, 'op');
    expect(result).toBe('ok');
  });

  it('rejects with TimeoutError when the budget is exceeded', async () => {
    const slow = new Promise((resolve) => setTimeout(() => resolve('late'), 50));
    await expect(withTimeout(slow, 5, 'op')).rejects.toBeInstanceOf(TimeoutError);
  });
});
