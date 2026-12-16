import request from 'supertest';
import path from 'path';
import jwt from 'jsonwebtoken';
import { createApp } from '../../src/app';
import { resetConfigCache } from '../../src/utils/config-loader';
import { resetPiiRulesCache } from '../../src/detectors/pii.detector';

describe('Phase 08 — PII detection endpoint', () => {
  const ORIGINAL_ENV = { ...process.env };
  const SECRET = 'test-secret';
  const ISSUER = 'genai-guardrail-dev';
  const AUDIENCE = 'genai-guardrail';

  const tok = (roles: string[]) =>
    jwt.sign({ roles }, SECRET, {
      algorithm: 'HS256', issuer: ISSUER, audience: AUDIENCE, subject: 'tester', expiresIn: '1h',
    });
  const tester = () => `Bearer ${tok(['moderation.tester'])}`;

  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    process.env.CONFIG_DIR = path.resolve(__dirname, '../../config');
    process.env.POLICY_FILE = 'moderation-policy.yaml';
    process.env.SECRET_RULES_FILE = 'secret-rules.yaml';
    process.env.TOKEN_POLICY_FILE = 'token-policy.yaml';
    process.env.FILE_POLICY_FILE = 'file-policy.yaml';
    process.env.PII_RULES_FILE = 'pii-rules.yaml';
    process.env.AUTH_PROFILE = 'local';
    process.env.JWT_SECRET = SECRET;
    process.env.JWT_ISSUER = ISSUER;
    process.env.JWT_AUDIENCE = AUDIENCE;
    resetConfigCache();
    resetPiiRulesCache();
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
    resetConfigCache();
    resetPiiRulesCache();
  });

  it('requires tester role -> 403 for user', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/detect/pii')
      .set('Authorization', `Bearer ${tok(['moderation.user'])}`)
      .send({ content: 'user@example.com' });
    expect(res.status).toBe(403);
  });

  it('valid email -> MASK with sanitizedContent', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/detect/pii')
      .set('Authorization', tester())
      .send({ content: 'Email me at user@example.com' });
    expect(res.status).toBe(200);
    expect(res.body.matched).toBe(true);
    expect(res.body.category).toBe('EMAIL_ADDRESS');
    expect(res.body.recommendedAction).toBe('MASK');
    expect(res.body.sanitizedContent).toBe('Email me at <EMAIL_MASKED>');
  });

  it('email-like but invalid -> no false positive (ALLOW)', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/detect/pii')
      .set('Authorization', tester())
      .send({ content: 'contact john [at] example dot com' });
    expect(res.status).toBe(200);
    expect(res.body.matched).toBe(false);
    expect(res.body.recommendedAction).toBe('ALLOW');
  });

  it('multiple PII values -> all masked', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/detect/pii')
      .set('Authorization', tester())
      .send({ content: 'Reach user@example.com or 555-123-4567' });
    expect(res.status).toBe(200);
    expect(res.body.sanitizedContent).toBe('Reach <EMAIL_MASKED> or <PHONE_MASKED>');
  });

  it('payment card (valid Luhn) -> BLOCK and masked, raw value absent', async () => {
    const app = createApp();
    const card = '4111 1111 1111 1111';
    const res = await request(app)
      .post('/api/v1/detect/pii')
      .set('Authorization', tester())
      .send({ content: `pay with ${card}` });
    expect(res.status).toBe(200);
    expect(res.body.recommendedAction).toBe('BLOCK');
    expect(res.body.sanitizedContent).toContain('<CARD_MASKED>');
    // Raw card value must not appear anywhere in the response.
    expect(JSON.stringify(res.body)).not.toContain('4111');
  });

  it('a card does not also report an overlapping 4-4-4 government id (no double-report)', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/detect/pii')
      .set('Authorization', tester())
      .send({ content: 'pay with 4111 1111 1111 1111' });
    expect(res.status).toBe(200);
    expect(res.body.findings).toHaveLength(1);
    expect(res.body.findings[0].category).toBe('PAYMENT_CARD');
  });

  it('non-string content -> 400', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/detect/pii')
      .set('Authorization', tester())
      .send({ content: 123 });
    expect(res.status).toBe(400);
  });
});
