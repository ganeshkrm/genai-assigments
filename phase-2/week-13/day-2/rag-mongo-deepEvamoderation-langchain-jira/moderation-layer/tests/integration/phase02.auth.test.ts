import request from 'supertest';
import path from 'path';
import jwt from 'jsonwebtoken';
import { createApp } from '../../src/app';
import { resetConfigCache } from '../../src/utils/config-loader';

/**
 * Phase 02 — Authentication.
 * Covers the architecture's Phase 02 Postman checks as automated tests.
 */
describe('Phase 02 — Authentication', () => {
  const ORIGINAL_ENV = { ...process.env };
  const SECRET = 'test-secret';
  const ISSUER = 'genai-guardrail-dev';
  const AUDIENCE = 'genai-guardrail';

  function sign(payload: object, opts: jwt.SignOptions = {}): string {
    return jwt.sign(payload, SECRET, {
      algorithm: 'HS256',
      issuer: ISSUER,
      audience: AUDIENCE,
      subject: 'dev-user',
      expiresIn: '1h',
      ...opts,
    });
  }

  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    process.env.CONFIG_DIR = path.resolve(__dirname, '../../config');
    process.env.POLICY_FILE = 'moderation-policy.yaml';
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

  it('no Authorization header -> 401 UNAUTHENTICATED', async () => {
    const app = createApp();
    const res = await request(app).post('/api/v1/moderate').send({ content: 'hi' });
    expect(res.status).toBe(401);
    expect(res.body.error).toBe('UNAUTHENTICATED');
    expect(res.body).toHaveProperty('requestId');
  });

  it('malformed Authorization header (no Bearer) -> 401', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/moderate')
      .set('Authorization', 'Token abc')
      .send({ content: 'hi' });
    expect(res.status).toBe(401);
    expect(res.body.error).toBe('UNAUTHENTICATED');
  });

  it('invalid token (bad signature) -> 401', async () => {
    const app = createApp();
    const bad = jwt.sign({ sub: 'x' }, 'WRONG-SECRET', {
      algorithm: 'HS256',
      issuer: ISSUER,
      audience: AUDIENCE,
      expiresIn: '1h',
    });
    const res = await request(app)
      .post('/api/v1/moderate')
      .set('Authorization', `Bearer ${bad}`)
      .send({ content: 'hi' });
    expect(res.status).toBe(401);
    expect(res.body.error).toBe('UNAUTHENTICATED');
  });

  it('wrong issuer -> 401', async () => {
    const app = createApp();
    const token = sign({}, { issuer: 'someone-else' });
    const res = await request(app)
      .post('/api/v1/moderate')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'hi' });
    expect(res.status).toBe(401);
  });

  it('wrong audience -> 401', async () => {
    const app = createApp();
    const token = sign({}, { audience: 'other-aud' });
    const res = await request(app)
      .post('/api/v1/moderate')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'hi' });
    expect(res.status).toBe(401);
  });

  it('expired token -> 401', async () => {
    const app = createApp();
    const token = sign({}, { expiresIn: -10 }); // already expired
    const res = await request(app)
      .post('/api/v1/moderate')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'hi' });
    expect(res.status).toBe(401);
    expect(res.body.error).toBe('UNAUTHENTICATED');
  });

  it('valid token -> reaches handler (200, authenticated)', async () => {
    const app = createApp();
    const token = sign({ roles: ['moderation.user'] });
    const res = await request(app)
      .post('/api/v1/moderate')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'hi' });
    expect(res.status).toBe(200);
    // Phase 12: the handler now returns the normalization + signals envelope.
    expect(res.body.subject).toBe('dev-user');
    expect(res.body.roles).toEqual(['moderation.user']);
    expect(res.body.normalization).toBeDefined();
  });

  it('fails closed with 503 when no verification secret is configured', async () => {
    delete process.env.JWT_SECRET;
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/moderate')
      .set('Authorization', 'Bearer whatever')
      .send({ content: 'hi' });
    expect(res.status).toBe(503);
    expect(res.body.error).toBe('GUARDRAIL_PROCESSING_FAILED');
  });

  it('401 response never echoes the submitted token', async () => {
    const app = createApp();
    const bad = 'super-secret-token-value-123';
    const res = await request(app)
      .post('/api/v1/moderate')
      .set('Authorization', `Bearer ${bad}`)
      .send({ content: 'hi' });
    expect(res.status).toBe(401);
    expect(JSON.stringify(res.body)).not.toContain(bad);
  });
});
