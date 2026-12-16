import request from 'supertest';
import path from 'path';
import jwt from 'jsonwebtoken';
import { createApp } from '../../src/app';
import { resetConfigCache } from '../../src/utils/config-loader';
import { resetConfidentialRulesCache } from '../../src/detectors/confidential.detector';

describe('Phase 09 — Confidential business data', () => {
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
    process.env.CONFIDENTIAL_RULES_FILE = 'confidential-rules.yaml';
    process.env.AUTH_PROFILE = 'local';
    process.env.JWT_SECRET = SECRET;
    process.env.JWT_ISSUER = ISSUER;
    process.env.JWT_AUDIENCE = AUDIENCE;
    resetConfigCache();
    resetConfidentialRulesCache();
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
    resetConfigCache();
    resetConfidentialRulesCache();
  });

  const post = (app: ReturnType<typeof createApp>, body: object) =>
    request(app).post('/api/v1/detect/confidential').set('Authorization', tester()).send(body);

  it('requires tester role -> 403 for user', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/detect/confidential')
      .set('Authorization', `Bearer ${tok(['moderation.user'])}`)
      .send({ content: 'RESTRICTED file' });
    expect(res.status).toBe(403);
  });

  it('public sample -> allow (no match)', async () => {
    const app = createApp();
    const res = await post(app, { content: 'This is a public product brochure.' });
    expect(res.status).toBe(200);
    expect(res.body.matched).toBe(false);
    expect(res.body.recommendedAction).toBe('ALLOW');
  });

  it('restricted marker without authorization -> BLOCK', async () => {
    const app = createApp();
    const res = await post(app, { content: 'This document is RESTRICTED - do not share.' });
    expect(res.status).toBe(200);
    expect(res.body.matched).toBe(true);
    expect(res.body.classification).toBe('RESTRICTED');
    expect(res.body.recommendedAction).toBe('BLOCK');
    expect(res.body.ruleId).toBe('CONF-RESTRICTED-001');
  });

  it('restricted marker WITH authorized role -> ALLOW (policy permits)', async () => {
    const app = createApp();
    const res = await post(app, {
      content: 'This document is RESTRICTED - do not share.',
      context: { roles: ['restricted-reader'] },
    });
    expect(res.status).toBe(200);
    expect(res.body.classification).toBe('RESTRICTED');
    expect(res.body.recommendedAction).toBe('ALLOW');
  });

  it('confidential marker authorized -> MASK (policy permits)', async () => {
    const app = createApp();
    const res = await post(app, {
      content: 'CONFIDENTIAL pricing sheet',
      context: { roles: ['confidential-reader'] },
    });
    expect(res.status).toBe(200);
    expect(res.body.classification).toBe('CONFIDENTIAL');
    expect(res.body.recommendedAction).toBe('MASK');
  });

  it('highest classification wins (RESTRICTED over INTERNAL)', async () => {
    const app = createApp();
    const res = await post(app, { content: 'INTERNAL notes about a RESTRICTED topic' });
    expect(res.body.classification).toBe('RESTRICTED');
    expect(res.body.recommendedAction).toBe('BLOCK');
  });

  it('never exposes the confidential matched text', async () => {
    const app = createApp();
    const secretProject = 'PRJ-4821';
    const res = await post(app, { content: `notes for ${secretProject} rollout` });
    expect(res.status).toBe(200);
    // Response reports classification/ruleId only — not the matched code.
    expect(JSON.stringify(res.body)).not.toContain(secretProject);
  });

  it('non-string content -> 400', async () => {
    const app = createApp();
    const res = await post(app, { content: 42 });
    expect(res.status).toBe(400);
  });
});
