import request from 'supertest';
import path from 'path';
import jwt from 'jsonwebtoken';
import { createApp } from '../../src/app';
import { resetConfigCache } from '../../src/utils/config-loader';

/**
 * Phase 05 — Request and Schema Validation (POST /api/v1/moderate).
 */
describe('Phase 05 — Request / Schema Validation', () => {
  const ORIGINAL_ENV = { ...process.env };
  const SECRET = 'test-secret';
  const ISSUER = 'genai-guardrail-dev';
  const AUDIENCE = 'genai-guardrail';

  const userToken = () =>
    jwt.sign({ roles: ['moderation.user'] }, SECRET, {
      algorithm: 'HS256',
      issuer: ISSUER,
      audience: AUDIENCE,
      subject: 'dev-user',
      expiresIn: '1h',
    });

  const auth = () => `Bearer ${userToken()}`;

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
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
    resetConfigCache();
  });

  it('missing content -> 400 INVALID_REQUEST fields=[content]', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/moderate')
      .set('Authorization', auth())
      .send({});
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('INVALID_REQUEST');
    expect(res.body.fields).toContain('content');
  });

  it('numeric content -> 400 INVALID_REQUEST fields=[content]', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/moderate')
      .set('Authorization', auth())
      .send({ content: 12345 });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('INVALID_REQUEST');
    expect(res.body.fields).toEqual(['content']);
  });

  it('empty content -> 400 (min length)', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/moderate')
      .set('Authorization', auth())
      .send({ content: '' });
    expect(res.status).toBe(400);
    expect(res.body.fields).toContain('content');
  });

  it('unknown top-level field -> 400 (dangerous/unexpected structure rejected)', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/moderate')
      .set('Authorization', auth())
      .send({ content: 'hi', __proto__hack: { a: 1 }, extra: 'x' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('INVALID_REQUEST');
  });

  it('disallowed metadata field -> 400', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/moderate')
      .set('Authorization', auth())
      .send({ content: 'hi', metadata: { evil: 'x' } });
    expect(res.status).toBe(400);
    expect(res.body.fields.join(',')).toMatch(/metadata/);
  });

  it('invalid applicationId format -> 400', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/moderate')
      .set('Authorization', auth())
      .send({ content: 'hi', applicationId: 'bad id with spaces!' });
    expect(res.status).toBe(400);
    expect(res.body.fields).toContain('applicationId');
  });

  it('valid payload -> 200 (reaches handler)', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/moderate')
      .set('Authorization', auth())
      .send({
        content: 'Please summarize the approved product document.',
        applicationId: 'demo-rag-app',
        conversationId: 'conv-001',
        metadata: { channel: 'postman', locale: 'en-GB' },
      });
    expect(res.status).toBe(200);
    // Phase 12: valid request now flows through normalization + signals.
    expect(res.body.normalization).toBeDefined();
    expect(res.body.recommendedAction).toBe('ALLOW');
  });

  it('malformed JSON body -> 400 INVALID_REQUEST', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/moderate')
      .set('Authorization', auth())
      .set('Content-Type', 'application/json')
      .send('{ "content": "oops" '); // broken JSON
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('INVALID_REQUEST');
  });

  it('wrong content-type -> 415 UNSUPPORTED_MEDIA_TYPE', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/moderate')
      .set('Authorization', auth())
      .set('Content-Type', 'text/plain')
      .send('content=hi');
    expect(res.status).toBe(415);
    expect(res.body.error).toBe('UNSUPPORTED_MEDIA_TYPE');
  });

  it('validation runs AFTER auth (no token -> 401, not 400)', async () => {
    const app = createApp();
    const res = await request(app).post('/api/v1/moderate').send({ content: 12345 });
    expect(res.status).toBe(401);
  });
});
