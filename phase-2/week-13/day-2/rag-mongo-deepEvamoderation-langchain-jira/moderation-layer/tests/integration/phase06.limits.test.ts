import request from 'supertest';
import path from 'path';
import jwt from 'jsonwebtoken';
import { createApp } from '../../src/app';
import { resetConfigCache } from '../../src/utils/config-loader';
import { resetTokenPolicyCache } from '../../src/validators/token.validator';

/**
 * Phase 06 — Rate, Payload and Token Limits.
 */
describe('Phase 06 — Limits', () => {
  const ORIGINAL_ENV = { ...process.env };
  const SECRET = 'test-secret';
  const ISSUER = 'genai-guardrail-dev';
  const AUDIENCE = 'genai-guardrail';

  function tok(roles: string[]): string {
    return jwt.sign({ roles }, SECRET, {
      algorithm: 'HS256',
      issuer: ISSUER,
      audience: AUDIENCE,
      subject: 'u',
      expiresIn: '1h',
    });
  }
  const userAuth = () => `Bearer ${tok(['moderation.user'])}`;
  const testerAuth = () => `Bearer ${tok(['moderation.tester'])}`;

  function baseEnv() {
    process.env = { ...ORIGINAL_ENV };
    process.env.CONFIG_DIR = path.resolve(__dirname, '../../config');
    process.env.POLICY_FILE = 'moderation-policy.yaml';
    process.env.SECRET_RULES_FILE = 'secret-rules.yaml';
    process.env.TOKEN_POLICY_FILE = 'token-policy.yaml';
    process.env.AUTH_PROFILE = 'local';
    process.env.JWT_SECRET = SECRET;
    process.env.JWT_ISSUER = ISSUER;
    process.env.JWT_AUDIENCE = AUDIENCE;
  }

  beforeEach(() => {
    baseEnv();
    resetConfigCache();
    resetTokenPolicyCache();
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
    resetConfigCache();
    resetTokenPolicyCache();
  });

  // --- /validate/tokens diagnostic ---------------------------------------

  it('validate/tokens: below limit -> valid ALLOW', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/validate/tokens')
      .set('Authorization', testerAuth())
      .send({ content: 'hello world' });
    expect(res.status).toBe(200);
    expect(res.body.valid).toBe(true);
    expect(res.body.recommendedAction).toBe('ALLOW');
    expect(res.body.maxInputTokens).toBe(20000);
  });

  it('validate/tokens: above limit -> valid=false BLOCK', async () => {
    process.env.TOKEN_MAX_INPUT = '5';
    resetTokenPolicyCache();
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/validate/tokens')
      .set('Authorization', testerAuth())
      .send({ content: 'a'.repeat(100) });
    expect(res.status).toBe(200);
    expect(res.body.valid).toBe(false);
    expect(res.body.recommendedAction).toBe('BLOCK');
  });

  it('validate/tokens: requires tester role -> 403 for user', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/validate/tokens')
      .set('Authorization', userAuth())
      .send({ content: 'hi' });
    expect(res.status).toBe(403);
  });

  // --- /moderate input token pre-check -----------------------------------

  it('moderate: input over token limit -> 413 BLOCK', async () => {
    process.env.TOKEN_MAX_INPUT = '5';
    resetTokenPolicyCache();
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/moderate')
      .set('Authorization', userAuth())
      .send({ content: 'a'.repeat(100) });
    expect(res.status).toBe(413);
    expect(res.body.error).toBe('BLOCK');
    expect(res.body.reason).toBe('INPUT_TOKENS_EXCEEDED');
  });

  it('moderate: input under token limit -> 200', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/moderate')
      .set('Authorization', userAuth())
      .send({ content: 'a small prompt' });
    expect(res.status).toBe(200);
  });

  // --- Payload byte limit ------------------------------------------------

  it('oversized request body -> 413', async () => {
    process.env.MAX_REQUEST_BYTES = '1024'; // 1 KiB
    resetTokenPolicyCache();
    const app = createApp();
    const big = 'x'.repeat(5000);
    const res = await request(app)
      .post('/api/v1/moderate')
      .set('Authorization', userAuth())
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ content: big }));
    expect(res.status).toBe(413);
  });

  // --- Rate limiting -----------------------------------------------------

  it('repeated calls over rate threshold -> 429', async () => {
    process.env.RATE_LIMIT_MAX = '2';
    process.env.RATE_LIMIT_WINDOW_MS = '60000';
    resetTokenPolicyCache();
    const app = createApp();

    const send = () =>
      request(app)
        .post('/api/v1/moderate')
        .set('Authorization', userAuth())
        .set('X-Application-Id', 'rate-test-app')
        .send({ content: 'hi' });

    const r1 = await send();
    const r2 = await send();
    const r3 = await send();
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(429);
    expect(r3.body.error).toBe('RATE_LIMITED');
  });
});
