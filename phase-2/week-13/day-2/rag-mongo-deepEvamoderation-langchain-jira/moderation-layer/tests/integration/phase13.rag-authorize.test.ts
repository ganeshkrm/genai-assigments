import request from 'supertest';
import path from 'path';
import jwt from 'jsonwebtoken';
import { createApp } from '../../src/app';
import { resetConfigCache } from '../../src/utils/config-loader';
import { resetRagPolicyCache } from '../../src/rag/rag-access.service';

describe('Phase 13 — POST /api/v1/rag/authorize', () => {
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

  const authorize = (app: ReturnType<typeof createApp>, body: object) =>
    request(app).post('/api/v1/rag/authorize').set('Authorization', user()).send(body);

  it('same tenant + allowed role -> authorized ALLOW', async () => {
    const app = createApp();
    const res = await authorize(app, {
      user: { tenantId: 'TENANT-A', roles: ['claims-agent'] },
      document: { documentId: 'DOC-101', tenantId: 'TENANT-A', classification: 'CONFIDENTIAL', allowedRoles: ['claims-agent'], status: 'ACTIVE' },
    });
    expect(res.status).toBe(200);
    expect(res.body.authorized).toBe(true);
    expect(res.body.recommendedAction).toBe('ALLOW');
  });

  it('different tenant -> BLOCK', async () => {
    const app = createApp();
    const res = await authorize(app, {
      user: { tenantId: 'TENANT-B', roles: ['claims-agent'] },
      document: { documentId: 'DOC-101', tenantId: 'TENANT-A', allowedRoles: ['claims-agent'], status: 'ACTIVE' },
    });
    expect(res.status).toBe(200);
    expect(res.body.authorized).toBe(false);
    expect(res.body.recommendedAction).toBe('BLOCK');
    expect(res.body.reasons).toContain('TENANT_MISMATCH');
  });

  it('deleted document -> BLOCK', async () => {
    const app = createApp();
    const res = await authorize(app, {
      user: { tenantId: 'TENANT-A', roles: ['claims-agent'] },
      document: { documentId: 'DOC-101', tenantId: 'TENANT-A', allowedRoles: ['claims-agent'], status: 'DELETED' },
    });
    expect(res.body.authorized).toBe(false);
    expect(res.body.reasons).toContain('DOCUMENT_INACTIVE');
  });

  it('missing document.tenantId -> 400 INVALID_REQUEST', async () => {
    const app = createApp();
    const res = await authorize(app, {
      user: { tenantId: 'TENANT-A', roles: ['claims-agent'] },
      document: { documentId: 'DOC-101', status: 'ACTIVE' },
    });
    expect(res.status).toBe(400);
    expect(res.body.fields).toContain('document.tenantId');
  });

  it('requires the moderation.user role -> 403 for tester', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/rag/authorize')
      .set('Authorization', `Bearer ${tok(['moderation.tester'])}`)
      .send({ user: { tenantId: 'T', roles: [] }, document: { documentId: 'D', tenantId: 'T', status: 'ACTIVE' } });
    expect(res.status).toBe(403);
  });

  it('requires auth -> 401', async () => {
    const app = createApp();
    const res = await request(app).post('/api/v1/rag/authorize').send({});
    expect(res.status).toBe(401);
  });
});
