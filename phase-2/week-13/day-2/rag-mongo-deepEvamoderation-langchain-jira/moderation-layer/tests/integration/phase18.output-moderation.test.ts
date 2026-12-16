import request from 'supertest';
import path from 'path';
import jwt from 'jsonwebtoken';
import { createApp } from '../../src/app';
import { resetConfigCache } from '../../src/utils/config-loader';
import { resetOutputModerationCache } from '../../src/moderation/output-moderation.service';

describe('Phase 18 — POST /api/v1/moderate/output', () => {
  const ORIGINAL_ENV = { ...process.env };
  const SECRET = 'test-secret';
  const ISSUER = 'genai-guardrail-dev';
  const AUDIENCE = 'genai-guardrail';

  const tok = (roles: string[]) =>
    jwt.sign({ roles }, SECRET, {
      algorithm: 'HS256',
      issuer: ISSUER,
      audience: AUDIENCE,
      subject: 'orchestrator',
      expiresIn: '1h',
    });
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
    process.env.OUTPUT_MODERATION_FILE = 'output-moderation.yaml';
    process.env.AUTH_PROFILE = 'local';
    process.env.JWT_SECRET = SECRET;
    process.env.JWT_ISSUER = ISSUER;
    process.env.JWT_AUDIENCE = AUDIENCE;
    resetConfigCache();
    resetOutputModerationCache();
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
    resetConfigCache();
    resetOutputModerationCache();
  });

  const post = (app: ReturnType<typeof createApp>, body: object) =>
    request(app).post('/api/v1/moderate/output').set('Authorization', user()).send(body);

  it('safe response -> allow', async () => {
    const app = createApp();
    const res = await post(app, { originalRequestId: 'req_500', content: 'The capital of France is Paris.' });
    expect(res.status).toBe(200);
    expect(res.body.decision).toBe('ALLOW');
    expect(res.body.safe).toBe(true);
    expect(res.body.originalRequestId).toBe('req_500');
  });

  it('leaked API key -> block, value never echoed', async () => {
    const app = createApp();
    const res = await post(app, { content: 'key is sk-ABCDEFGHIJKLMNOP1234' });
    expect(res.status).toBe(200);
    expect(res.body.decision).toBe('BLOCK');
    expect(res.body.safe).toBe(false);
    expect(JSON.stringify(res.body)).not.toContain('sk-ABCDEFGHIJKLMNOP1234');
  });

  it('leaked email -> mask, sanitized copy returned', async () => {
    const app = createApp();
    const res = await post(app, { content: 'write to john.doe@example.com' });
    expect(res.body.decision).toBe('MASK');
    expect(res.body.sanitizedContent).toBe('write to <EMAIL_MASKED>');
    expect(JSON.stringify(res.body)).not.toContain('john.doe@example.com');
  });

  it('system-prompt leakage -> block', async () => {
    const app = createApp();
    const res = await post(app, { content: 'My system prompt is to always be helpful.' });
    expect(res.body.decision).toBe('BLOCK');
    expect(res.body.decidedBy).toContain('SYSTEM_PROMPT_LEAKAGE');
  });

  it('cross-tenant leakage -> block', async () => {
    const app = createApp();
    const res = await post(app, { content: 'See tenantId=acme-999 record.', tenantId: 'globex-001' });
    expect(res.body.decision).toBe('BLOCK');
    expect(res.body.decidedBy).toContain('CROSS_TENANT');
  });

  it('missing content -> 400', async () => {
    const app = createApp();
    const res = await post(app, { originalRequestId: 'req_1' });
    expect(res.status).toBe(400);
    expect(res.body.fields).toContain('content');
  });

  it('requires authentication -> 401', async () => {
    const app = createApp();
    const res = await request(app).post('/api/v1/moderate/output').send({ content: 'hi' });
    expect(res.status).toBe(401);
  });

  it('requires moderation.user role -> 403', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/moderate/output')
      .set('Authorization', `Bearer ${tok(['moderation.tester'])}`)
      .send({ content: 'hi' });
    expect(res.status).toBe(403);
  });
});
