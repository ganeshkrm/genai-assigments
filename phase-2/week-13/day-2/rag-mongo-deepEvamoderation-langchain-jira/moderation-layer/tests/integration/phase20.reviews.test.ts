import request from 'supertest';
import path from 'path';
import jwt from 'jsonwebtoken';
import { createApp } from '../../src/app';
import { resetConfigCache } from '../../src/utils/config-loader';
import { resetReviewStore } from '../../src/reviews/review.store';

describe('Phase 20 — escalation reviews & audit correlation', () => {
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
  const reviewer = () => `Bearer ${tok(['moderation.reviewer'])}`;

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
    process.env.AUTH_PROFILE = 'local';
    process.env.JWT_SECRET = SECRET;
    process.env.JWT_ISSUER = ISSUER;
    process.env.JWT_AUDIENCE = AUDIENCE;
    resetConfigCache();
    resetReviewStore();
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
    resetConfigCache();
    resetReviewStore();
  });

  it('escalated case creates a review id (PENDING / ESCALATE)', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/reviews')
      .set('Authorization', user())
      .send({ originalRequestId: 'req_500', findings: [{ control: 'INJECTION', category: 'DIRECT', ruleId: 'INJ-001' }] });
    expect(res.status).toBe(201);
    expect(res.body.reviewId).toMatch(/^REV-\d+$/);
    expect(res.body.status).toBe('PENDING');
    expect(res.body.decision).toBe('ESCALATE');
  });

  it('reviewer endpoint requires the reviewer role (user -> 403)', async () => {
    const app = createApp();
    const res = await request(app).get('/api/v1/reviews').set('Authorization', user());
    expect(res.status).toBe(403);
  });

  it('reviewer can list reviews', async () => {
    const app = createApp();
    await request(app).post('/api/v1/reviews').set('Authorization', user()).send({ originalRequestId: 'req_500' });
    const res = await request(app).get('/api/v1/reviews').set('Authorization', reviewer());
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.reviews)).toBe(true);
    expect(res.body.reviews.length).toBeGreaterThanOrEqual(1);
  });

  it('stored review contains rule IDs but not the raw secret', async () => {
    const app = createApp();
    // The gateway only ever escalates SAFE findings; a raw secret value must not
    // be persisted even if a caller tries to attach it.
    const create = await request(app)
      .post('/api/v1/reviews')
      .set('Authorization', user())
      .send({
        originalRequestId: 'req_777',
        findings: [{ control: 'SECRET', category: 'API_KEY', ruleId: 'SECRET-PROVIDER-001', rawValue: 'sk-LEAK-ME-1234567890' }],
      });
    const id = create.body.reviewId;
    const res = await request(app).get(`/api/v1/reviews/${id}`).set('Authorization', reviewer());
    expect(res.status).toBe(200);
    expect(res.body.review.findings[0].ruleId).toBe('SECRET-PROVIDER-001');
    expect(JSON.stringify(res.body)).not.toContain('sk-LEAK-ME-1234567890');
  });

  it('unknown review id -> 404', async () => {
    const app = createApp();
    const res = await request(app).get('/api/v1/reviews/REV-9999').set('Authorization', reviewer());
    expect(res.status).toBe(404);
  });

  it('logs maintain request correlation (X-Correlation-Id echoed; review keeps origin id)', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/reviews')
      .set('Authorization', user())
      .set('X-Correlation-Id', 'corr-abc-123')
      .send({ originalRequestId: 'req_500' });
    expect(res.headers['x-request-id']).toBe('corr-abc-123');
    expect(res.body.requestId).toBe('corr-abc-123');

    const got = await request(app).get(`/api/v1/reviews/${res.body.reviewId}`).set('Authorization', reviewer());
    expect(got.body.review.requestId).toBe('req_500');
  });

  it('requires authentication -> 401', async () => {
    const app = createApp();
    const res = await request(app).post('/api/v1/reviews').send({});
    expect(res.status).toBe(401);
  });
});
