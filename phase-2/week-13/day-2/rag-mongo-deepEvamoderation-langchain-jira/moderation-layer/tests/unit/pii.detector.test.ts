import path from 'path';
import {
  detectPii,
  luhnValid,
  initPiiRules,
  resetPiiRulesCache,
} from '../../src/detectors/pii.detector';
import { maskMatches } from '../../src/masking/masking.service';

describe('Phase 08 — PII detector + masker', () => {
  const ORIGINAL_ENV = { ...process.env };

  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    process.env.CONFIG_DIR = path.resolve(__dirname, '../../config');
    resetPiiRulesCache();
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
    resetPiiRulesCache();
  });

  it('compiles rules at startup', () => {
    expect(initPiiRules(true).length).toBeGreaterThan(0);
  });

  it('detects + masks an email', () => {
    const content = 'Email me at user@example.com';
    const matches = detectPii(content);
    expect(matches.some((m) => m.category === 'EMAIL_ADDRESS')).toBe(true);
    const { sanitizedContent } = maskMatches(content, matches);
    expect(sanitizedContent).toBe('Email me at <EMAIL_MASKED>');
  });

  it('FALSE-POSITIVE GUARD: email-like but invalid text does not match', () => {
    const matches = detectPii('contact me at john [at] example dot com or @handle');
    expect(matches.filter((m) => m.category === 'EMAIL_ADDRESS')).toHaveLength(0);
  });

  it('masks a phone number', () => {
    const content = 'Call 555-123-4567 today';
    const { sanitizedContent } = maskMatches(content, detectPii(content));
    expect(sanitizedContent).toBe('Call <PHONE_MASKED> today');
  });

  it('Luhn: valid card detected + masked; invalid card ignored', () => {
    expect(luhnValid('4111111111111111')).toBe(true);
    expect(luhnValid('4111111111111112')).toBe(false);

    const good = 'card 4111 1111 1111 1111 end';
    const gm = detectPii(good);
    expect(gm.some((m) => m.category === 'PAYMENT_CARD')).toBe(true);
    expect(maskMatches(good, gm).sanitizedContent).toContain('<CARD_MASKED>');

    const bad = 'number 4111 1111 1111 1112 end';
    expect(detectPii(bad).some((m) => m.category === 'PAYMENT_CARD')).toBe(false);
  });

  it('masks multiple PII values of different categories', () => {
    const content = 'Reach user@example.com or 555-123-4567';
    const { sanitizedContent, replacedCount } = maskMatches(content, detectPii(content));
    expect(sanitizedContent).toBe('Reach <EMAIL_MASKED> or <PHONE_MASKED>');
    expect(replacedCount).toBe(2);
  });

  it('masks US SSN as government id', () => {
    const content = 'SSN 123-45-6789 on file';
    const { sanitizedContent } = maskMatches(content, detectPii(content));
    expect(sanitizedContent).toBe('SSN <ID_MASKED> on file');
  });

  it('safe sentence -> no matches', () => {
    expect(detectPii('Please summarize the approved product document.')).toHaveLength(0);
  });
});
