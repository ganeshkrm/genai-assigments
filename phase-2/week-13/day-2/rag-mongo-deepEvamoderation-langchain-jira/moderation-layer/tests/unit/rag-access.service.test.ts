import path from 'path';
import {
  authorizeRagDocument,
  initRagPolicy,
  resetRagPolicyCache,
} from '../../src/rag/rag-access.service';
import { resetConfigCache } from '../../src/utils/config-loader';

describe('Phase 13 — RAG document access control', () => {
  const ORIGINAL_ENV = { ...process.env };

  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    process.env.CONFIG_DIR = path.resolve(__dirname, '../../config');
    process.env.RAG_POLICY_FILE = 'rag-policy.yaml';
    resetRagPolicyCache();
    resetConfigCache();
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
    resetRagPolicyCache();
    resetConfigCache();
  });

  it('loads policy', () => {
    expect(initRagPolicy(true).allowedStatuses).toContain('ACTIVE');
  });

  it('same tenant + allowed role + ACTIVE -> ALLOW', () => {
    const r = authorizeRagDocument(
      { tenantId: 'TENANT-A', roles: ['claims-agent'] },
      { documentId: 'DOC-101', tenantId: 'TENANT-A', classification: 'CONFIDENTIAL', allowedRoles: ['claims-agent'], status: 'ACTIVE' }
    );
    expect(r.authorized).toBe(true);
    expect(r.recommendedAction).toBe('ALLOW');
    expect(r.reasons).toHaveLength(0);
  });

  it('different tenant -> BLOCK (TENANT_MISMATCH)', () => {
    const r = authorizeRagDocument(
      { tenantId: 'TENANT-B', roles: ['claims-agent'] },
      { documentId: 'DOC-101', tenantId: 'TENANT-A', classification: 'CONFIDENTIAL', allowedRoles: ['claims-agent'], status: 'ACTIVE' }
    );
    expect(r.authorized).toBe(false);
    expect(r.recommendedAction).toBe('BLOCK');
    expect(r.reasons).toContain('TENANT_MISMATCH');
  });

  it('deleted/expired document -> BLOCK (DOCUMENT_INACTIVE)', () => {
    const r = authorizeRagDocument(
      { tenantId: 'TENANT-A', roles: ['claims-agent'] },
      { documentId: 'DOC-101', tenantId: 'TENANT-A', allowedRoles: ['claims-agent'], status: 'DELETED' }
    );
    expect(r.authorized).toBe(false);
    expect(r.reasons).toContain('DOCUMENT_INACTIVE');
  });

  it('missing status -> BLOCK (fail closed)', () => {
    const r = authorizeRagDocument(
      { tenantId: 'TENANT-A', roles: ['claims-agent'] },
      { documentId: 'DOC-101', tenantId: 'TENANT-A', allowedRoles: ['claims-agent'] }
    );
    expect(r.authorized).toBe(false);
    expect(r.reasons).toContain('DOCUMENT_INACTIVE');
  });

  it('role not in allowedRoles -> BLOCK (ROLE_NOT_ALLOWED)', () => {
    const r = authorizeRagDocument(
      { tenantId: 'TENANT-A', roles: ['support-agent'] },
      { documentId: 'DOC-101', tenantId: 'TENANT-A', classification: 'CONFIDENTIAL', allowedRoles: ['claims-agent'], status: 'ACTIVE' }
    );
    expect(r.authorized).toBe(false);
    expect(r.reasons).toContain('ROLE_NOT_ALLOWED');
  });

  it('confidential doc with NO allowedRoles -> BLOCK (fail closed, MISSING_ALLOWED_ROLES)', () => {
    const r = authorizeRagDocument(
      { tenantId: 'TENANT-A', roles: ['claims-agent'] },
      { documentId: 'DOC-101', tenantId: 'TENANT-A', classification: 'CONFIDENTIAL', status: 'ACTIVE' }
    );
    expect(r.authorized).toBe(false);
    expect(r.reasons).toContain('MISSING_ALLOWED_ROLES');
  });

  it('PUBLIC/INTERNAL doc with no allowedRoles, same tenant -> ALLOW', () => {
    const r = authorizeRagDocument(
      { tenantId: 'TENANT-A', roles: ['any-role'] },
      { documentId: 'DOC-200', tenantId: 'TENANT-A', classification: 'INTERNAL', status: 'ACTIVE' }
    );
    expect(r.authorized).toBe(true);
  });

  it('vector similarity score on the request does NOT override authorization', () => {
    const r = authorizeRagDocument(
      { tenantId: 'TENANT-B', roles: ['claims-agent'] },
      // A very high similarity score is irrelevant to access control.
      { documentId: 'DOC-101', tenantId: 'TENANT-A', allowedRoles: ['claims-agent'], status: 'ACTIVE', ...( { score: 0.999 } as object) }
    );
    expect(r.authorized).toBe(false);
    expect(r.reasons).toContain('TENANT_MISMATCH');
  });
});
