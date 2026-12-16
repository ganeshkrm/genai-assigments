import { EventEmitter } from 'events';
import path from 'path';
import { Request, Response } from 'express';
import { auditMiddleware } from '../../src/middleware/audit.middleware';
import * as auditService from '../../src/audit/audit.service';
import { resetConfigCache } from '../../src/utils/config-loader';

/**
 * Phase 20 — the audit middleware emits exactly one safe audit event per
 * request, on response finish, carrying correlation + decision + status.
 */
describe('Phase 20 — audit middleware', () => {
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

  it('emits one audit event with safe fields when the response finishes', () => {
    const spy = jest.spyOn(auditService, 'emitAudit').mockImplementation(() => undefined);

    const res = new EventEmitter() as unknown as Response;
    (res as unknown as { statusCode: number }).statusCode = 200;
    (res as unknown as { locals: Record<string, unknown> }).locals = {
      audit: { decision: 'BLOCK', findings: [{ control: 'SECRET', category: 'API_KEY', ruleId: 'SECRET-PROVIDER-001' }] },
    };

    const req = {
      requestId: 'req_abc',
      auth: { subject: 'orchestrator', roles: ['moderation.user'], applicationId: 'app-1', claims: {} },
    } as unknown as Request;

    const next = jest.fn();
    auditMiddleware(req, res, next);
    expect(next).toHaveBeenCalled();

    (res as unknown as EventEmitter).emit('finish');

    expect(spy).toHaveBeenCalledTimes(1);
    const event = spy.mock.calls[0][0];
    expect(event.requestId).toBe('req_abc');
    expect(event.subjectId).toBe('orchestrator');
    expect(event.applicationId).toBe('app-1');
    expect(event.policyVersion).toBe('1.0.0');
    expect(event.decision).toBe('BLOCK');
    expect(event.httpStatus).toBe(200);
    expect(event.findings[0].ruleId).toBe('SECRET-PROVIDER-001');
    expect(typeof event.processingTimeMs).toBe('number');
    expect(typeof event.timestamp).toBe('string');
    spy.mockRestore();
  });

  it('emits null decision/findings when no handler recorded them', () => {
    const spy = jest.spyOn(auditService, 'emitAudit').mockImplementation(() => undefined);
    const res = new EventEmitter() as unknown as Response;
    (res as unknown as { statusCode: number }).statusCode = 404;
    (res as unknown as { locals: Record<string, unknown> }).locals = {};
    const req = { requestId: 'req_none' } as unknown as Request;

    auditMiddleware(req, res, jest.fn());
    (res as unknown as EventEmitter).emit('finish');

    const event = spy.mock.calls[0][0];
    expect(event.decision).toBeNull();
    expect(event.findings).toEqual([]);
    expect(event.subjectId).toBeNull();
    expect(event.reviewId).toBeNull();
    expect(event.httpStatus).toBe(404);
    spy.mockRestore();
  });
});
