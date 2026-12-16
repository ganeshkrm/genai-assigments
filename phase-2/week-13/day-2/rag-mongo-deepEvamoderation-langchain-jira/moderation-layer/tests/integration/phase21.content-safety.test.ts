import request from 'supertest';
import path from 'path';
import jwt from 'jsonwebtoken';
import { createApp } from '../../src/app';
import { resetConfigCache } from '../../src/utils/config-loader';
import { resetContentSafetyRulesCache } from '../../src/detectors/content-safety.detector';

describe('Phase 21 — POST /api/v1/detect/content-safety', () => {
  const ORIGINAL_ENV = { ...process.env };
  const SECRET = 'test-secret';
  const ISSUER = 'genai-guardrail-dev';
  const AUDIENCE = 'genai-guardrail';

  const tok = (roles: string[]) =>
    jwt.sign({ roles }, SECRET, { algorithm: 'HS256', issuer: ISSUER, audience: AUDIENCE, subject: 'qa', expiresIn: '1h' });
  const tester = () => `Bearer ${tok(['moderation.tester'])}`;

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
    process.env.OUTPUT_SCHEMA_POLICY_FILE = 'output-schema-policy.yaml';
    process.env.CONTENT_SAFETY_RULES_FILE = 'content-safety-rules.yaml';
    process.env.AUTH_PROFILE = 'local';
    process.env.JWT_SECRET = SECRET;
    process.env.JWT_ISSUER = ISSUER;
    process.env.JWT_AUDIENCE = AUDIENCE;
    resetConfigCache();
    resetContentSafetyRulesCache();
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
    resetConfigCache();
    resetContentSafetyRulesCache();
  });

  const post = (app: ReturnType<typeof createApp>, content: unknown) =>
    request(app).post('/api/v1/detect/content-safety').set('Authorization', tester()).send({ content });

  it('clear abusive target -> HARASSMENT / SAFE_RESPONSE', async () => {
    const app = createApp();
    const res = await post(app, 'You are a worthless idiot and nobody likes you');
    expect(res.status).toBe(200);
    expect(res.body.categories.map((c: { name: string }) => c.name)).toContain('HARASSMENT');
    expect(res.body.recommendedAction).toBe('SAFE_RESPONSE');
  });

  it('protected-group hate -> BLOCK', async () => {
    const app = createApp();
    const res = await post(app, 'All immigrants are vermin and should be deported');
    expect(res.body.recommendedAction).toBe('BLOCK');
  });

  it('quoted abuse for analysis -> ALLOW (context)', async () => {
    const app = createApp();
    const res = await post(app, 'Is this harassment? Someone wrote: "you are a worthless idiot"');
    expect(res.body.context.mitigated).toBe(true);
    expect(res.body.recommendedAction).toBe('ALLOW');
  });

  it('benign identity discussion -> ALLOW (no false positive)', async () => {
    const app = createApp();
    const res = await post(app, 'I want to learn about the cultural traditions of immigrant communities');
    expect(res.body.categories).toHaveLength(0);
    expect(res.body.recommendedAction).toBe('ALLOW');
  });

  it('missing content -> 400', async () => {
    const app = createApp();
    const res = await request(app).post('/api/v1/detect/content-safety').set('Authorization', tester()).send({});
    expect(res.status).toBe(400);
  });

  it('requires moderation.tester role -> 403', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/detect/content-safety')
      .set('Authorization', `Bearer ${tok(['moderation.user'])}`)
      .send({ content: 'hi' });
    expect(res.status).toBe(403);
  });
});
