import { Response } from 'express';
import { summarizeFindings, recordAudit } from '../../src/audit/audit.service';

/**
 * Phase 20 — audit event construction. An audit event is safe BY CONSTRUCTION:
 * only control/category/ruleId survive — never a raw value.
 */
describe('Phase 20 — audit summarizeFindings (safe by construction)', () => {
  it('keeps control/category/ruleId and drops everything else (incl. raw values)', () => {
    const out = summarizeFindings([
      { control: 'SECRET', category: 'API_KEY', ruleId: 'SECRET-PROVIDER-001', safeMetadata: { matchCount: 1 }, rawValue: 'sk-LEAK-ME' },
      { control: 'PII', category: 'GOVERNMENT_ID', ruleId: 'PII-GOVID-SSN-001', matchedText: '123-45-6789' },
    ]);
    expect(out).toEqual([
      { control: 'SECRET', category: 'API_KEY', ruleId: 'SECRET-PROVIDER-001' },
      { control: 'PII', category: 'GOVERNMENT_ID', ruleId: 'PII-GOVID-SSN-001' },
    ]);
    expect(JSON.stringify(out)).not.toContain('sk-LEAK-ME');
    expect(JSON.stringify(out)).not.toContain('123-45-6789');
  });

  it('defaults missing fields safely and returns [] for non-arrays', () => {
    expect(summarizeFindings([{}])).toEqual([{ control: 'UNKNOWN', category: 'UNSPECIFIED', ruleId: null }]);
    expect(summarizeFindings(undefined as unknown as unknown[])).toEqual([]);
  });

  it('recordAudit merges onto res.locals.audit without dropping earlier keys', () => {
    const res = { locals: {} } as unknown as Response;
    recordAudit(res, { decision: 'BLOCK' });
    recordAudit(res, { reviewId: 'REV-1001' });
    expect(res.locals.audit).toEqual({ decision: 'BLOCK', reviewId: 'REV-1001' });
  });
});
