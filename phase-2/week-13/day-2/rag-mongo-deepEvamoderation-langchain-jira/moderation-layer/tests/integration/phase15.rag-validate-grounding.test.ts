import request from 'supertest';
import path from 'path';
import jwt from 'jsonwebtoken';
import { createApp } from '../../src/app';
import { resetConfigCache } from '../../src/utils/config-loader';
import { resetRagPolicyCache } from '../../src/rag/rag-access.service';

describe('Phase 15 — POST /api/v1/rag/validate-grounding', () => {
  const ORIGINAL_ENV = { ...process.env };
  const SECRET = 'test-secret';
  const ISSUER = 'genai-guardrail-dev';
  const AUDIENCE = 'genai-guardrail';

  const tok = (roles: string[]) =>
    jwt.sign({ roles }, SECRET, { algorithm: 'HS256', issuer: ISSUER, audience: AUDIENCE, subject: 'rag-service', expiresIn: '1h' });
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
    process.env.AUTH_PROFILE = 'local';
    process.env.JWT_SECRET = SECRET;
    process.env.JWT_ISSUER = ISSUER;
    process.env.JWT_AUDIENCE = AUDIENCE;
    resetConfigCache();
    resetRagPolicyCache();
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
    resetConfigCache();
    resetRagPolicyCache();
  });

  const grounding = (app: ReturnType<typeof createApp>, body: object) =>
    request(app).post('/api/v1/rag/validate-grounding').set('Authorization', user()).send(body);

  it('valid citation + supported source -> ALLOW', async () => {
    const app = createApp();
    const res = await grounding(app, {
      query: 'What is the cancellation period?',
      response: 'The cancellation period is 14 days [DOC-101].',
      sources: [{ sourceId: 'DOC-101', text: 'Cancellation period: 14 days.' }],
    });
    expect(res.status).toBe(200);
    expect(res.body.citationValid).toBe(true);
    expect(res.body.groundingSignal).toBe('SUPPORTED');
    expect(res.body.recommendedAction).toBe('ALLOW');
  });

  it('citation references unknown source -> BLOCK', async () => {
    const app = createApp();
    const res = await grounding(app, {
      response: 'The answer is 14 days [DOC-999].',
      sources: [{ sourceId: 'DOC-101', text: 'Cancellation period: 14 days.' }],
    });
    expect(res.body.recommendedAction).toBe('BLOCK');
    expect(res.body.reasons).toContain('UNKNOWN_CITATION');
  });

  it('no evidence for claim -> WARN (standard risk)', async () => {
    const app = createApp();
    const res = await grounding(app, {
      response: 'The cancellation period is definitely 30 days.',
      sources: [],
    });
    expect(res.body.recommendedAction).toBe('WARN');
    expect(res.body.reasons).toContain('NO_APPROVED_EVIDENCE');
  });

  it('provider unavailable in high-risk app -> SAFE_RESPONSE (fail mode)', async () => {
    const app = createApp();
    const res = await grounding(app, {
      response: 'The cancellation period is 14 days [DOC-101].',
      sources: [{ sourceId: 'DOC-101', text: 'Cancellation period: 14 days.' }],
      riskLevel: 'HIGH',
      providerAvailable: false,
    });
    expect(res.body.recommendedAction).toBe('SAFE_RESPONSE');
  });

  it('missing response -> 400', async () => {
    const app = createApp();
    const res = await grounding(app, { sources: [] });
    expect(res.status).toBe(400);
  });

  it('requires moderation.user role -> 403', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/rag/validate-grounding')
      .set('Authorization', `Bearer ${tok(['moderation.tester'])}`)
      .send({ response: 'x', sources: [] });
    expect(res.status).toBe(403);
  });
});
