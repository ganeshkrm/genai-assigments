import request from 'supertest';
import path from 'path';
import jwt from 'jsonwebtoken';
import { createApp } from '../../src/app';
import { resetConfigCache } from '../../src/utils/config-loader';
import { resetSecretRulesCache } from '../../src/detectors/secret.detector';

/**
 * Phase 04 — POST /api/v1/detect/secrets (diagnostic, tester role).
 */
describe('Phase 04 — Secret detection endpoint', () => {
  const ORIGINAL_ENV = { ...process.env };
  const SECRET = 'test-secret';
  const ISSUER = 'genai-guardrail-dev';
  const AUDIENCE = 'genai-guardrail';

  function token(roles: string[]): string {
    return jwt.sign({ roles }, SECRET, {
      algorithm: 'HS256',
      issuer: ISSUER,
      audience: AUDIENCE,
      subject: 'tester',
      expiresIn: '1h',
    });
  }

  const tester = () => `Bearer ${token(['moderation.tester'])}`;

  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    process.env.CONFIG_DIR = path.resolve(__dirname, '../../config');
    process.env.POLICY_FILE = 'moderation-policy.yaml';
    process.env.SECRET_RULES_FILE = 'secret-rules.yaml';
    process.env.AUTH_PROFILE = 'local';
    process.env.JWT_SECRET = SECRET;
    process.env.JWT_ISSUER = ISSUER;
    process.env.JWT_AUDIENCE = AUDIENCE;
    resetConfigCache();
    resetSecretRulesCache();
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
    resetConfigCache();
    resetSecretRulesCache();
  });

  it('requires auth -> 401', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/detect/secrets')
      .send({ content: 'api_key = demo-secret-value' });
    expect(res.status).toBe(401);
  });

  it('requires tester role -> 403 for a user token', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/detect/secrets')
      .set('Authorization', `Bearer ${token(['moderation.user'])}`)
      .send({ content: 'api_key = demo-secret-value' });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('FORBIDDEN');
  });

  it('secret assignment -> BLOCK signal with rule id', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/detect/secrets')
      .set('Authorization', tester())
      .send({ content: 'api_key = demo-secret-value' });
    expect(res.status).toBe(200);
    expect(res.body.matched).toBe(true);
    expect(res.body.category).toBe('API_KEY');
    expect(res.body.recommendedAction).toBe('BLOCK');
    expect(res.body.ruleId).toBe('SECRET-APIKEY-001');
  });

  it('word "key" in a normal sentence does NOT block', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/detect/secrets')
      .set('Authorization', tester())
      .send({ content: 'The key to success is consistency.' });
    expect(res.status).toBe(200);
    expect(res.body.matched).toBe(false);
    expect(res.body.recommendedAction).toBe('ALLOW');
  });

  it('response does NOT echo the secret value', async () => {
    const app = createApp();
    const secretVal = 'leaked-secret-abc123';
    const res = await request(app)
      .post('/api/v1/detect/secrets')
      .set('Authorization', tester())
      .send({ content: `api_key = ${secretVal}` });
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toContain(secretVal);
  });

  it('non-string content -> 400 INVALID_REQUEST', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/detect/secrets')
      .set('Authorization', tester())
      .send({ content: 12345 });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('INVALID_REQUEST');
  });
});
