import request from 'supertest';
import path from 'path';
import { createApp } from '../../src/app';
import { resetConfigCache } from '../../src/utils/config-loader';

/**
 * Phase 01 — API Setup and Health Check.
 * Covers the architecture's Phase 01 Postman checks as automated tests.
 */
describe('Phase 01 — Health & Readiness', () => {
  const ORIGINAL_ENV = { ...process.env };

  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    process.env.CONFIG_DIR = path.resolve(__dirname, '../../config');
    process.env.POLICY_FILE = 'moderation-policy.yaml';
    resetConfigCache();
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
    resetConfigCache();
  });

  it('GET /health -> 200 with status UP', async () => {
    const app = createApp();
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      status: 'UP',
      service: 'genai-guardrail-gateway',
    });
  });

  it('GET /ready -> 200 READY with policyVersion when config is valid', async () => {
    const app = createApp();
    const res = await request(app).get('/ready');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('READY');
    expect(res.body.policyVersion).toBe('1.0.0');
  });

  it('GET /ready -> 503 NOT_READY when a required config file is broken/missing', async () => {
    // Point at a non-existent policy file to simulate "break one required config".
    process.env.POLICY_FILE = 'does-not-exist.yaml';
    resetConfigCache();
    const app = createApp();
    const res = await request(app).get('/ready');
    expect(res.status).toBe(503);
    expect(res.body.status).not.toBe('READY');
    expect(res.body.status).toBe('NOT_READY');
  });

  it('Unknown route -> 404 with safe body and no stack trace', async () => {
    const app = createApp();
    const res = await request(app).get('/this/route/does/not/exist');
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('NOT_FOUND');
    expect(res.body).toHaveProperty('requestId');
    expect(JSON.stringify(res.body)).not.toMatch(/at .*\(.*\.ts/); // no stack
    expect(JSON.stringify(res.body)).not.toMatch(/node_modules/);
  });

  it('every response carries a requestId header (X-Request-Id)', async () => {
    const app = createApp();
    const res = await request(app).get('/health');
    expect(res.headers['x-request-id']).toMatch(/^req_/);
  });

  it('honours inbound X-Correlation-Id as the request id', async () => {
    const app = createApp();
    const res = await request(app)
      .get('/health')
      .set('X-Correlation-Id', 'corr-123');
    expect(res.headers['x-request-id']).toBe('corr-123');
  });

  it('sets common security headers (helmet)', async () => {
    const app = createApp();
    const res = await request(app).get('/health');
    expect(res.headers).toHaveProperty('x-content-type-options', 'nosniff');
  });
});
