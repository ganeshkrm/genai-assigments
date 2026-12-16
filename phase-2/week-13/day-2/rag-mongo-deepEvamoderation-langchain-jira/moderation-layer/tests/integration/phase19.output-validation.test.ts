import request from 'supertest';
import path from 'path';
import jwt from 'jsonwebtoken';
import { createApp } from '../../src/app';
import { resetConfigCache } from '../../src/utils/config-loader';
import { resetOutputSchemaPolicyCache } from '../../src/validators/output-schema.validator';

describe('Phase 19 — POST /api/v1/validate/output', () => {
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
    resetOutputSchemaPolicyCache();
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
    resetConfigCache();
    resetOutputSchemaPolicyCache();
  });

  const post = (app: ReturnType<typeof createApp>, body: object) =>
    request(app).post('/api/v1/validate/output').set('Authorization', user()).send(body);

  it('valid JSON -> allow', async () => {
    const app = createApp();
    const res = await post(app, {
      originalRequestId: 'req_600',
      contract: 'json',
      schemaId: 'answer-with-sources',
      output: { answer: 'Paris', sources: ['doc1'] },
    });
    expect(res.status).toBe(200);
    expect(res.body.decision).toBe('ALLOW');
    expect(res.body.valid).toBe(true);
    expect(res.body.originalRequestId).toBe('req_600');
  });

  it('missing required field -> block + regenerate', async () => {
    const app = createApp();
    const res = await post(app, { contract: 'json', schemaId: 'answer-with-sources', output: { answer: 'Paris' } });
    expect(res.body.decision).toBe('BLOCK');
    expect(res.body.remediation).toBe('REGENERATE');
  });

  it('invalid type -> block', async () => {
    const app = createApp();
    const res = await post(app, { contract: 'json', schemaId: 'answer-with-sources', output: { answer: 'Paris', sources: 'doc1' } });
    expect(res.body.decision).toBe('BLOCK');
  });

  it('executable HTML in a text-only contract -> block', async () => {
    const app = createApp();
    const res = await post(app, { contract: 'text', output: 'Hello <script>steal()</script>' });
    expect(res.body.decision).toBe('BLOCK');
    expect(res.body.reasons[0].type).toBe('EXECUTABLE_CONTENT');
  });

  it('generated code with a forbidden API -> block (never executed)', async () => {
    const app = createApp();
    const res = await post(app, { contract: 'code', output: 'require("child_process").execSync("rm -rf /")' });
    expect(res.body.decision).toBe('BLOCK');
    expect(res.body.note).toMatch(/never executed/i);
  });

  it('unknown contract -> 400', async () => {
    const app = createApp();
    const res = await post(app, { contract: 'xml', output: 'x' });
    expect(res.status).toBe(400);
    expect(res.body.fields).toContain('contract');
  });

  it('missing output -> 400', async () => {
    const app = createApp();
    const res = await post(app, { contract: 'text' });
    expect(res.status).toBe(400);
    expect(res.body.fields).toContain('output');
  });

  it('requires moderation.user role -> 403', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/validate/output')
      .set('Authorization', `Bearer ${tok(['moderation.tester'])}`)
      .send({ contract: 'text', output: 'x' });
    expect(res.status).toBe(403);
  });
});
