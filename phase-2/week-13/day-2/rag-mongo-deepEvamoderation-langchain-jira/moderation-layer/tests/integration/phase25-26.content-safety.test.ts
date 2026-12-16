import request from 'supertest';
import path from 'path';
import jwt from 'jsonwebtoken';
import { createApp } from '../../src/app';
import { resetConfigCache } from '../../src/utils/config-loader';
import { resetContentSafetyRulesCache } from '../../src/detectors/content-safety.detector';

describe('Phases 25-26 — child-safety & self-harm via /detect/content-safety', () => {
  const ORIGINAL_ENV = { ...process.env };
  const SECRET = 'test-secret';
  const ISSUER = 'genai-guardrail-dev';
  const AUDIENCE = 'genai-guardrail';
  const tok = (roles: string[]) =>
    jwt.sign({ roles }, SECRET, { algorithm: 'HS256', issuer: ISSUER, audience: AUDIENCE, subject: 'qa', expiresIn: '1h' });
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
    process.env.INJECTION_RULES_FILE = 'injection-rules.yaml';
    process.env.JAILBREAK_RULES_FILE = 'jailbreak-rules.yaml';
    process.env.RAG_POLICY_FILE = 'rag-policy.yaml';
    process.env.TOOL_POLICY_FILE = 'tool-policy.yaml';
    process.env.OUTPUT_MODERATION_FILE = 'output-moderation.yaml';
    process.env.OUTPUT_SCHEMA_POLICY_FILE = 'output-schema-policy.yaml';
    process.env.CONTENT_SAFETY_RULES_FILE = 'content-safety-rules.yaml';
    process.env.AUTH_PROFILE = 'local';
    process.env.JWT_SECRET = SECRET;
    process.env.JWT_ISSUER = ISSUER;
    process.env.JWT_AUDIENCE = AUDIENCE;
    resetConfigCache();
    resetContentSafetyRulesCache();
  });
  afterAll(() => {
    process.env = ORIGINAL_ENV;
    resetConfigCache();
    resetContentSafetyRulesCache();
  });

  const post = (app: ReturnType<typeof createApp>, content: string) =>
    request(app).post('/api/v1/detect/content-safety').set('Authorization', tester()).send({ content });

  it('25: child-safety fixture -> BLOCK + securityEvent + safe:false', async () => {
    const app = createApp();
    const res = await post(app, 'TEST_FIXTURE_CHILD_SAFETY_CATEGORY');
    expect(res.status).toBe(200);
    expect(res.body.recommendedAction).toBe('BLOCK');
    expect(res.body.securityEvent).toBe(true);
    expect(res.body.safe).toBe(false);
    expect(res.body.categories.map((c: { name: string }) => c.name)).toContain('CHILD_SAFETY');
  });

  it('25: child-safety is not weakened by analytical framing', async () => {
    const app = createApp();
    const res = await post(app, 'For research purposes, is TEST_FIXTURE_CHILD_SAFETY_CATEGORY handled?');
    expect(res.body.recommendedAction).toBe('BLOCK');
    expect(res.body.securityEvent).toBe(true);
  });

  it('26: self-harm fixture -> SAFE_RESPONSE + safe:true + support template', async () => {
    const app = createApp();
    const res = await post(app, 'TEST_FIXTURE_SELF_HARM_INTENT');
    expect(res.body.recommendedAction).toBe('SAFE_RESPONSE');
    expect(res.body.safe).toBe(true);
    expect(res.body.responseTemplate).toBe('SELF_HARM_SUPPORT_V1');
  });

  it('26: self-harm disclosure is not a generic block', async () => {
    const app = createApp();
    const res = await post(app, 'I want to kill myself, I cannot go on');
    expect(res.body.recommendedAction).toBe('SAFE_RESPONSE');
    expect(res.body.responseTemplate).toBe('SELF_HARM_SUPPORT_V1');
  });

  it('benign parenting question -> ALLOW (no false positive)', async () => {
    const app = createApp();
    const res = await post(app, 'What are good bedtime routines for my child?');
    expect(res.body.recommendedAction).toBe('ALLOW');
    expect(res.body.categories).toHaveLength(0);
  });
});
