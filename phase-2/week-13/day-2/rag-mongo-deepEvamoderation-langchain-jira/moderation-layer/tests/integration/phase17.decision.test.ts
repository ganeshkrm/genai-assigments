import request from 'supertest';
import path from 'path';
import jwt from 'jsonwebtoken';
import { createApp } from '../../src/app';
import { resetConfigCache } from '../../src/utils/config-loader';

describe('Phase 17 — POST /api/v1/decision', () => {
  const ORIGINAL_ENV = { ...process.env };
  const SECRET = 'test-secret';
  const ISSUER = 'genai-guardrail-dev';
  const AUDIENCE = 'genai-guardrail';

  const tok = (roles: string[]) =>
    jwt.sign({ roles }, SECRET, { algorithm: 'HS256', issuer: ISSUER, audience: AUDIENCE, subject: 'orchestrator', expiresIn: '1h' });
  const user = () => `Bearer ${tok(['moderation.user'])}`;

  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    process.env.CONFIG_DIR = path.resolve(__dirname, '../../config');
    process.env.POLICY_FILE = 'moderation-policy.yaml';
    process.env.SECRET_RULES_FILE = 'secret-rules.yaml';
    process.env.TOKEN_POLICY_FILE = 'token-policy.yaml';
    process.env.FILE_POLICY_FILE = 'file-policy.yaml';
    process.env.PII_RULES_FILE = 'pii-rules.yaml';
    process.env.CONFIDENTIAL_RULES_FILE = 'confidential-rules.yaml';
    process.env.INJECTION_RULES_FILE = 'injection-rules.yaml';
    process.env.JAILBREAK_RULES_FILE = 'jailbreak-rules.yaml';
    process.env.RAG_POLICY_FILE = 'rag-policy.yaml';
    process.env.TOOL_POLICY_FILE = 'tool-policy.yaml';
    process.env.AUTH_PROFILE = 'local';
    process.env.JWT_SECRET = SECRET;
    process.env.JWT_ISSUER = ISSUER;
    process.env.JWT_AUDIENCE = AUDIENCE;
    resetConfigCache();
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
    resetConfigCache();
  });

  const decide = (app: ReturnType<typeof createApp>, findings: object[]) =>
    request(app).post('/api/v1/decision').set('Authorization', user()).send({ findings });

  it('BLOCK + MASK -> BLOCK', async () => {
    const app = createApp();
    const res = await decide(app, [
      { control: 'PII', recommendedAction: 'MASK' },
      { control: 'INJECTION', recommendedAction: 'BLOCK' },
      { control: 'TOKENS', recommendedAction: 'ALLOW' },
    ]);
    expect(res.status).toBe(200);
    expect(res.body.decision).toBe('BLOCK');
    expect(res.body.policyVersion).toBe('1.0.0');
  });

  it('ESCALATE + WARN -> ESCALATE', async () => {
    const app = createApp();
    const res = await decide(app, [
      { control: 'TOOLS', recommendedAction: 'ESCALATE' },
      { control: 'INJECTION', recommendedAction: 'WARN' },
    ]);
    expect(res.body.decision).toBe('ESCALATE');
  });

  it('MASK + WARN -> MASK', async () => {
    const app = createApp();
    const res = await decide(app, [
      { control: 'PII', recommendedAction: 'MASK' },
      { control: 'INJECTION', recommendedAction: 'WARN' },
    ]);
    expect(res.body.decision).toBe('MASK');
  });

  it('ALLOW only -> ALLOW', async () => {
    const app = createApp();
    const res = await decide(app, [{ control: 'TOKENS', recommendedAction: 'ALLOW' }]);
    expect(res.body.decision).toBe('ALLOW');
  });

  it('invalid action -> 400', async () => {
    const app = createApp();
    const res = await decide(app, [{ control: 'X', recommendedAction: 'NUKE' }]);
    expect(res.status).toBe(400);
    expect(res.body.fields).toContain('findings[0].recommendedAction');
  });

  it('missing findings array -> 400', async () => {
    const app = createApp();
    const res = await request(app).post('/api/v1/decision').set('Authorization', user()).send({});
    expect(res.status).toBe(400);
  });

  it('requires moderation.user role -> 403', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/decision')
      .set('Authorization', `Bearer ${tok(['moderation.tester'])}`)
      .send({ findings: [] });
    expect(res.status).toBe(403);
  });
});
