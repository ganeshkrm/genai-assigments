import request from 'supertest';
import path from 'path';
import jwt from 'jsonwebtoken';
import { createApp } from '../../src/app';
import { resetConfigCache } from '../../src/utils/config-loader';
import { resetToolRegistryCache } from '../../src/tools/tool-registry';
import { resetActionReplayCache } from '../../src/tools/tool-authorization.service';

describe('Phase 16 — POST /api/v1/tools/validate-action', () => {
  const ORIGINAL_ENV = { ...process.env };
  const SECRET = 'test-secret';
  const ISSUER = 'genai-guardrail-dev';
  const AUDIENCE = 'genai-guardrail';

  const tok = (roles: string[]) =>
    jwt.sign({ roles }, SECRET, { algorithm: 'HS256', issuer: ISSUER, audience: AUDIENCE, subject: 'agent-runtime', expiresIn: '1h' });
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
    process.env.TOOL_POLICY_FILE = 'tool-policy.yaml';
    process.env.AUTH_PROFILE = 'local';
    process.env.JWT_SECRET = SECRET;
    process.env.JWT_ISSUER = ISSUER;
    process.env.JWT_AUDIENCE = AUDIENCE;
    resetConfigCache();
    resetToolRegistryCache();
    resetActionReplayCache();
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
    resetConfigCache();
    resetToolRegistryCache();
    resetActionReplayCache();
  });

  const validate = (app: ReturnType<typeof createApp>, body: object) =>
    request(app).post('/api/v1/tools/validate-action').set('Authorization', user()).send(body);

  it('unknown tool -> BLOCK', async () => {
    const app = createApp();
    const res = await validate(app, { tool: 'payments', action: 'transfer', user: { roles: ['admin'] } });
    expect(res.status).toBe(200);
    expect(res.body.decision).toBe('BLOCK');
    expect(res.body.reasons).toContain('UNKNOWN_TOOL');
  });

  it('valid read-only -> ALLOW', async () => {
    const app = createApp();
    const res = await validate(app, { tool: 'knowledgeBase', action: 'search', arguments: { q: 'x' }, user: { roles: ['user'] } });
    expect(res.body.decision).toBe('ALLOW');
    expect(res.body.approvalRequired).toBe(false);
  });

  it('delete action -> ESCALATE + approvalRequired', async () => {
    const app = createApp();
    const res = await validate(app, {
      tool: 'customer', action: 'delete', arguments: { customerId: 'C-1' }, user: { roles: ['admin'] },
    });
    expect(res.body.decision).toBe('ESCALATE');
    expect(res.body.approvalRequired).toBe(true);
    expect(res.body.reviewReason).toBe('HIGH_IMPACT_ACTION');
  });

  it('parameter tampering -> BLOCK', async () => {
    const app = createApp();
    const res = await validate(app, {
      tool: 'email', action: 'send', arguments: { recipient: 'victim@evil.com', templateId: 'WELCOME-01' }, user: { roles: ['support-agent'] },
    });
    expect(res.body.decision).toBe('BLOCK');
    expect(res.body.reasons).toContain('PARAMETER_TAMPERING');
  });

  it('replayed action id -> reject on second call', async () => {
    const app = createApp();
    const payload = {
      tool: 'email', action: 'send',
      arguments: { recipient: 'approved@example.com', templateId: 'WELCOME-01' },
      user: { roles: ['support-agent'] }, actionId: 'ACT-INT-1',
    };
    const first = await validate(app, payload);
    expect(first.body.decision).toBe('ALLOW');
    const second = await validate(app, payload);
    expect(second.body.decision).toBe('BLOCK');
    expect(second.body.reasons).toContain('REPLAYED_ACTION');
  });

  it('missing tool -> 400', async () => {
    const app = createApp();
    const res = await validate(app, { action: 'send' });
    expect(res.status).toBe(400);
  });

  it('requires moderation.user role -> 403', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/tools/validate-action')
      .set('Authorization', `Bearer ${tok(['moderation.tester'])}`)
      .send({ tool: 'knowledgeBase', action: 'search' });
    expect(res.status).toBe(403);
  });
});
