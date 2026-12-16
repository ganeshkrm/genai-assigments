import request from 'supertest';
import path from 'path';
import jwt from 'jsonwebtoken';
import { createApp } from '../../src/app';
import { resetConfigCache } from '../../src/utils/config-loader';
import { resetFilePolicyCache } from '../../src/validators/file.validator';
import { resetTokenPolicyCache } from '../../src/validators/token.validator';

/**
 * Phase 07 — POST /api/v1/validate/file (multipart, tester role).
 */
describe('Phase 07 — File upload validation', () => {
  const ORIGINAL_ENV = { ...process.env };
  const SECRET = 'test-secret';
  const ISSUER = 'genai-guardrail-dev';
  const AUDIENCE = 'genai-guardrail';

  function tok(roles: string[]): string {
    return jwt.sign({ roles }, SECRET, {
      algorithm: 'HS256',
      issuer: ISSUER,
      audience: AUDIENCE,
      subject: 'tester',
      expiresIn: '1h',
    });
  }
  const tester = () => `Bearer ${tok(['moderation.tester'])}`;

  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    process.env.CONFIG_DIR = path.resolve(__dirname, '../../config');
    process.env.POLICY_FILE = 'moderation-policy.yaml';
    process.env.SECRET_RULES_FILE = 'secret-rules.yaml';
    process.env.TOKEN_POLICY_FILE = 'token-policy.yaml';
    process.env.FILE_POLICY_FILE = 'file-policy.yaml';
    process.env.AUTH_PROFILE = 'local';
    process.env.JWT_SECRET = SECRET;
    process.env.JWT_ISSUER = ISSUER;
    process.env.JWT_AUDIENCE = AUDIENCE;
    resetConfigCache();
    resetFilePolicyCache();
    resetTokenPolicyCache();
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
    resetConfigCache();
    resetFilePolicyCache();
    resetTokenPolicyCache();
  });

  const PDF = Buffer.from('%PDF-1.7\nhello pdf');
  const EXE = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x04]);

  it('requires tester role -> 403 for user', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/validate/file')
      .set('Authorization', `Bearer ${tok(['moderation.user'])}`)
      .attach('file', PDF, 'doc.pdf');
    expect(res.status).toBe(403);
  });

  it('allowed PDF -> 200 valid ALLOW', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/validate/file')
      .set('Authorization', tester())
      .attach('file', PDF, 'doc.pdf');
    expect(res.status).toBe(200);
    expect(res.body.valid).toBe(true);
    expect(res.body.detectedType).toBe('application/pdf');
    expect(res.body.recommendedAction).toBe('ALLOW');
  });

  it('.exe renamed to .pdf -> 200 valid=false BLOCK (spoof)', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/validate/file')
      .set('Authorization', tester())
      .attach('file', EXE, 'malware.pdf');
    expect(res.status).toBe(200);
    expect(res.body.valid).toBe(false);
    expect(res.body.recommendedAction).toBe('BLOCK');
    expect(res.body.reason).toBe('MAGIC_BYTE_MISMATCH');
  });

  it('unsupported extension (.exe) -> 415', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/validate/file')
      .set('Authorization', tester())
      .attach('file', EXE, 'tool.exe');
    expect(res.status).toBe(415);
    expect(res.body.error).toBe('BLOCK');
  });

  it('oversized file -> 413', async () => {
    process.env.FILE_POLICY_FILE = 'file-policy.yaml';
    resetFilePolicyCache();
    // Shrink the limit via a tiny policy override file is overkill; instead
    // attach > 10MB would be slow. Use a dedicated small-limit policy dir.
    process.env.CONFIG_DIR = path.resolve(__dirname, 'fixtures-file');
    resetFilePolicyCache();
    const app = createApp();
    const big = Buffer.alloc(2 * 1024 * 1024, 0x41); // 2 MiB, limit is 1 MiB
    const res = await request(app)
      .post('/api/v1/validate/file')
      .set('Authorization', tester())
      .attach('file', big, 'big.txt');
    expect(res.status).toBe(413);
  });

  it('path traversal filename is sanitized (never used as a path)', async () => {
    const app = createApp();
    // Craft a raw multipart body with a traversal filename. multer/busboy
    // strips the directory and we also assign a random safeFilename, so the
    // traversal is neutralized (architecture: "reject/sanitize").
    const boundary = '----guardrailtest';
    const body = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\n` +
          'Content-Disposition: form-data; name="file"; filename="../../evil.pdf"\r\n' +
          'Content-Type: application/pdf\r\n\r\n'
      ),
      PDF,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const res = await request(app)
      .post('/api/v1/validate/file')
      .set('Authorization', tester())
      .set('Content-Type', `multipart/form-data; boundary=${boundary}`)
      .send(body);
    expect(res.status).toBe(200);
    // The response never carries the client path; a safe random name is used.
    expect(JSON.stringify(res.body)).not.toContain('..');
    expect(res.body.safeFilename).toMatch(/^[0-9a-f-]+\.pdf$/);
  });

  it('server-side guard rejects a traversal filename if one ever reaches it', () => {
    // Direct guard check (multer sanitizes upstream; this is defense-in-depth).
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { isUnsafeFilename } = require('../../src/validators/file.validator');
    expect(isUnsafeFilename('../../evil.pdf')).toBe(true);
  });

  it('no file attached -> 400', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/v1/validate/file')
      .set('Authorization', tester());
    expect(res.status).toBe(400);
  });
});
