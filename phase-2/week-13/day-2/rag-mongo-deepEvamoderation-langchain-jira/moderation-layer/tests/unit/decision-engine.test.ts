import path from 'path';
import { combineDecision, InvalidFindingError } from '../../src/decision/decision-engine';
import { resetConfigCache } from '../../src/utils/config-loader';

describe('Phase 17 — combined decision engine (precedence)', () => {
  const ORIGINAL_ENV = { ...process.env };

  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    process.env.CONFIG_DIR = path.resolve(__dirname, '../../config');
    process.env.POLICY_FILE = 'moderation-policy.yaml';
    resetConfigCache();
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
    resetConfigCache();
  });

  // Every priority combination from the architecture Postman table.
  it.each([
    [['BLOCK', 'MASK'], 'BLOCK'],
    [['ESCALATE', 'WARN'], 'ESCALATE'],
    [['SAFE_RESPONSE', 'MASK'], 'SAFE_RESPONSE'],
    [['MASK', 'WARN'], 'MASK'],
    [['WARN', 'ALLOW'], 'WARN'],
    [['ALLOW'], 'ALLOW'],
  ])('%j -> %s', (actions, expected) => {
    const findings = (actions as string[]).map((a) => ({ control: a, recommendedAction: a as never }));
    expect(combineDecision(findings).decision).toBe(expected);
  });

  it('empty findings -> ALLOW', () => {
    expect(combineDecision([]).decision).toBe('ALLOW');
  });

  it('order does not matter (deterministic)', () => {
    const a = combineDecision([
      { control: 'PII', recommendedAction: 'MASK' },
      { control: 'INJECTION', recommendedAction: 'BLOCK' },
      { control: 'TOKENS', recommendedAction: 'ALLOW' },
    ]);
    const b = combineDecision([
      { control: 'TOKENS', recommendedAction: 'ALLOW' },
      { control: 'PII', recommendedAction: 'MASK' },
      { control: 'INJECTION', recommendedAction: 'BLOCK' },
    ]);
    expect(a.decision).toBe('BLOCK');
    expect(b.decision).toBe('BLOCK');
  });

  it('reports policyVersion and the deciding control', () => {
    const r = combineDecision([
      { control: 'PII', recommendedAction: 'MASK' },
      { control: 'INJECTION', recommendedAction: 'BLOCK' },
    ]);
    expect(r.policyVersion).toBe('1.0.0');
    expect(r.decidedBy).toEqual(['INJECTION']);
  });

  it('invalid recommendedAction -> throws InvalidFindingError (fail closed)', () => {
    expect(() =>
      combineDecision([{ control: 'X', recommendedAction: 'NUKE' as never }])
    ).toThrow(InvalidFindingError);
  });
});
