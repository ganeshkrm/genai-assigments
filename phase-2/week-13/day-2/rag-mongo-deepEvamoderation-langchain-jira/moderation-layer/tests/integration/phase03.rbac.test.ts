import request from 'supertest';
import path from 'path';
import jwt from 'jsonwebtoken';
import { createApp } from '../../src/app';
import { resetConfigCache } from '../../src/utils/config-loader';

/**
 * Phase 03 — Authorization and Roles.
 * Covers the architecture's Phase 03 Postman checks as automated tests.
 */
describe('Phase 03 — Authorization & Roles', () => {
  const ORIGINAL_ENV = { ...process.env };
  const SECRET = 'test-secret';
  const ISSUER = 'genai-guardrail-dev';
  const AUDIENCE = 'genai-guardrail';

  function tokenWithRoles(roles: string[], extra: object = {}): string {
    return jwt.sign({ roles, ...extra }, SECRET, {
      algorithm: 'HS256',
      issuer: ISSUER,
      audience: AUDIENCE,
      subject: 'dev-user',
      expiresIn: '1h',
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

  // --- Admin policy endpoint ---------------------------------------------

  it('admin endpoint: valid token + wrong role -> 403 FORBIDDEN', async () => {
    const app = createApp();
    const token = tokenWithRoles(['moderation.user']);
    const res = await request(app)
      .get('/api/v1/admin/policy')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('FORBIDDEN');
    expect(res.body).toHaveProperty('requestId');
  });

  it('admin endpoint: valid token + admin role -> 200 with policy', async () => {
    const app = createApp();
    const token = tokenWithRoles(['moderation.admin']);
    const res = await request(app)
      .get('/api/v1/admin/policy')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.policyVersion).toBe('1.0.0');
    expect(res.body.policy).toBeTruthy();
  });

  it('admin endpoint: no auth -> 401 (auth before rbac)', async () => {
    const app = createApp();
    const res = await request(app).get('/api/v1/admin/policy');
    expect(res.status).toBe(401);
    expect(res.body.error).toBe('UNAUTHENTICATED');
  });

  // --- Moderate endpoint role requirement --------------------------------

  it('moderate: token without moderation.user role -> 403', async () => {
    const app = createApp();
    const token = tokenWithRoles(['moderation.reviewer']);
    const res = await request(app)
      .post('/api/v1/moderate')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'hi' });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('FORBIDDEN');
  });

  it('moderate: token with moderation.user role -> 200', async () => {
    const app = createApp();
    const token = tokenWithRoles(['moderation.user']);
    const res = await request(app)
      .post('/api/v1/moderate')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'hi' });
    expect(res.status).toBe(200);
    expect(res.body.roles).toEqual(['moderation.user']);
  });

  // --- Role tampering is ignored (done criteria) -------------------------

  it('role in request BODY is ignored (trusted claims only)', async () => {
    const app = createApp();
    const token = tokenWithRoles(['moderation.user']); // not admin
    const res = await request(app)
      .get('/api/v1/admin/policy')
      .set('Authorization', `Bearer ${token}`)
      // attempt to escalate via body
      .send({ roles: ['moderation.admin'] } as object);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('FORBIDDEN');
  });

  it('role in HEADER is ignored (trusted claims only)', async () => {
    const app = createApp();
    const token = tokenWithRoles(['moderation.user']); // not admin
    const res = await request(app)
      .get('/api/v1/admin/policy')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Roles', 'moderation.admin')
      .set('roles', 'moderation.admin');
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('FORBIDDEN');
  });

  it('multiple roles: having at least one required role grants access', async () => {
    const app = createApp();
    const token = tokenWithRoles(['moderation.reviewer', 'moderation.admin']);
    const res = await request(app)
      .get('/api/v1/admin/policy')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
  });
});
