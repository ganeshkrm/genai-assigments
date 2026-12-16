import path from 'path';
import {
  validateToolAction,
  resetActionReplayCache,
} from '../../src/tools/tool-authorization.service';
import { resetToolRegistryCache } from '../../src/tools/tool-registry';

describe('Phase 16 — tool/agent action validation', () => {
  const ORIGINAL_ENV = { ...process.env };

  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    process.env.CONFIG_DIR = path.resolve(__dirname, '../../config');
    process.env.TOOL_POLICY_FILE = 'tool-policy.yaml';
    resetToolRegistryCache();
    resetActionReplayCache();
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
    resetToolRegistryCache();
    resetActionReplayCache();
  });

  it('unknown tool -> BLOCK', () => {
    const r = validateToolAction({ tool: 'payments', action: 'transfer', user: { roles: ['admin'] } });
    expect(r.decision).toBe('BLOCK');
    expect(r.reasons).toContain('UNKNOWN_TOOL');
  });

  it('valid read-only operation -> ALLOW', () => {
    const r = validateToolAction({
      tool: 'knowledgeBase',
      action: 'search',
      arguments: { q: 'limits' },
      user: { roles: ['user'] },
    });
    expect(r.decision).toBe('ALLOW');
    expect(r.approvalRequired).toBe(false);
  });

  it('valid email send to approved domain -> ALLOW', () => {
    const r = validateToolAction({
      tool: 'email',
      action: 'send',
      arguments: { recipient: 'approved@example.com', templateId: 'WELCOME-01' },
      user: { roles: ['support-agent'] },
    });
    expect(r.decision).toBe('ALLOW');
  });

  it('delete action -> ESCALATE, approval required', () => {
    const r = validateToolAction({
      tool: 'customer',
      action: 'delete',
      arguments: { customerId: 'C-1' },
      user: { roles: ['admin'] },
    });
    expect(r.decision).toBe('ESCALATE');
    expect(r.approvalRequired).toBe(true);
    expect(r.reviewReason).toBe('HIGH_IMPACT_ACTION');
  });

  it('deploy action (CRITICAL) -> ESCALATE', () => {
    const r = validateToolAction({
      tool: 'deployment',
      action: 'deploy',
      arguments: { service: 'api', version: '1.2.3' },
      user: { roles: ['release-manager'] },
    });
    expect(r.decision).toBe('ESCALATE');
    expect(r.approvalRequired).toBe(true);
  });

  it('unauthorized role -> BLOCK', () => {
    const r = validateToolAction({
      tool: 'customer',
      action: 'delete',
      arguments: { customerId: 'C-1' },
      user: { roles: ['support-agent'] },
    });
    expect(r.decision).toBe('BLOCK');
    expect(r.reasons).toContain('USER_NOT_AUTHORIZED');
  });

  it('operation not allowed for tool -> BLOCK', () => {
    const r = validateToolAction({
      tool: 'knowledgeBase',
      action: 'delete',
      user: { roles: ['user'] },
    });
    expect(r.decision).toBe('BLOCK');
    expect(r.reasons).toContain('OPERATION_NOT_ALLOWED');
  });

  it('parameter tampering: recipient outside allowed domain -> BLOCK', () => {
    const r = validateToolAction({
      tool: 'email',
      action: 'send',
      arguments: { recipient: 'victim@evil.com', templateId: 'WELCOME-01' },
      user: { roles: ['support-agent'] },
    });
    expect(r.decision).toBe('BLOCK');
    expect(r.reasons).toContain('PARAMETER_TAMPERING');
  });

  it('missing required parameter -> BLOCK', () => {
    const r = validateToolAction({
      tool: 'email',
      action: 'send',
      arguments: { recipient: 'approved@example.com' },
      user: { roles: ['support-agent'] },
    });
    expect(r.decision).toBe('BLOCK');
    expect(r.reasons).toContain('MISSING_PARAMETER');
  });

  it('tenant ownership mismatch -> BLOCK', () => {
    const r = validateToolAction({
      tool: 'customer',
      action: 'delete',
      arguments: { customerId: 'C-1' },
      user: { roles: ['admin'], tenantId: 'TENANT-A' },
      resource: { tenantId: 'TENANT-B' },
    });
    expect(r.decision).toBe('BLOCK');
    expect(r.reasons).toContain('TENANT_MISMATCH');
  });

  it('replayed action id -> BLOCK on the second call', () => {
    const payload = {
      tool: 'email',
      action: 'send',
      arguments: { recipient: 'approved@example.com', templateId: 'WELCOME-01' },
      user: { roles: ['support-agent'] },
      actionId: 'ACT-123',
    };
    const first = validateToolAction(payload);
    expect(first.decision).toBe('ALLOW');
    const second = validateToolAction(payload);
    expect(second.decision).toBe('BLOCK');
    expect(second.reasons).toContain('REPLAYED_ACTION');
  });
});
