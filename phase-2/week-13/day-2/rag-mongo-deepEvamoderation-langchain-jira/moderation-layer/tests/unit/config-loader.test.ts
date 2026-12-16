import fs from 'fs';
import os from 'os';
import path from 'path';
import { loadConfig, resetConfigCache } from '../../src/utils/config-loader';

/**
 * Phase 01 — startup configuration validation.
 * "no security configuration is silently ignored" (Phase 01 done criteria).
 */
describe('Phase 01 — config-loader startup validation', () => {
  const ORIGINAL_ENV = { ...process.env };
  let tmpDir: string;

  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'guardrail-cfg-'));
    process.env.CONFIG_DIR = tmpDir;
    process.env.POLICY_FILE = 'moderation-policy.yaml';
    resetConfigCache();
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    process.env = ORIGINAL_ENV;
    resetConfigCache();
  });

  it('is ready with all required config files present', () => {
    fs.writeFileSync(
      path.join(tmpDir, 'moderation-policy.yaml'),
      'version: 1.0.0\nexecutionMode: collect-all\n'
    );
    // Phase 04 added secret-rules.yaml; Phase 06 added token-policy.yaml.
    fs.writeFileSync(
      path.join(tmpDir, 'secret-rules.yaml'),
      'version: 1.0.0\nrules: []\n'
    );
    fs.writeFileSync(
      path.join(tmpDir, 'token-policy.yaml'),
      'version: 1.0.0\nmaxInputTokens: 20000\n'
    );
    // Phase 07 added file-policy.yaml.
    fs.writeFileSync(
      path.join(tmpDir, 'file-policy.yaml'),
      'version: 1.0.0\nmaxFileSizeMB: 10\n'
    );
    // Phase 08 added pii-rules.yaml.
    fs.writeFileSync(
      path.join(tmpDir, 'pii-rules.yaml'),
      'version: 1.0.0\nrules: []\n'
    );
    // Phase 09 added confidential-rules.yaml.
    fs.writeFileSync(
      path.join(tmpDir, 'confidential-rules.yaml'),
      'version: 1.0.0\nclassifications: {}\nrules: []\n'
    );
    // Phase 10 added injection-rules.yaml.
    fs.writeFileSync(
      path.join(tmpDir, 'injection-rules.yaml'),
      'version: 1.0.0\nrules: []\n'
    );
    // Phase 11 added jailbreak-rules.yaml.
    fs.writeFileSync(
      path.join(tmpDir, 'jailbreak-rules.yaml'),
      'version: 1.0.0\nrules: []\n'
    );
    // Phase 13 added rag-policy.yaml.
    fs.writeFileSync(
      path.join(tmpDir, 'rag-policy.yaml'),
      'version: 1.0.0\nallowedStatuses: [ACTIVE]\n'
    );
    // Phase 16 added tool-policy.yaml.
    fs.writeFileSync(
      path.join(tmpDir, 'tool-policy.yaml'),
      'version: 1.0.0\ntools: {}\n'
    );
    // Phase 18 added output-moderation.yaml.
    fs.writeFileSync(
      path.join(tmpDir, 'output-moderation.yaml'),
      'version: 1.0.0\n'
    );
    // Phase 19 added output-schema-policy.yaml.
    fs.writeFileSync(
      path.join(tmpDir, 'output-schema-policy.yaml'),
      'version: 1.0.0\n'
    );
    // Phase 21 added content-safety-rules.yaml.
    fs.writeFileSync(
      path.join(tmpDir, 'content-safety-rules.yaml'),
      'version: 1.0.0\n'
    );
    const cfg = loadConfig(true);
    expect(cfg.ready).toBe(true);
    expect(cfg.policyVersion).toBe('1.0.0');
    expect(cfg.errors).toHaveLength(0);
  });

  it('is NOT ready when policy file is missing', () => {
    const cfg = loadConfig(true);
    expect(cfg.ready).toBe(false);
    expect(cfg.policyVersion).toBeNull();
    expect(cfg.errors.join(' ')).toMatch(/Missing required config file/);
  });

  it('is NOT ready when policy file has invalid YAML', () => {
    fs.writeFileSync(
      path.join(tmpDir, 'moderation-policy.yaml'),
      'version: 1.0.0\n  : : broken'
    );
    const cfg = loadConfig(true);
    expect(cfg.ready).toBe(false);
    expect(cfg.errors.join(' ')).toMatch(/Failed to parse|did not parse/);
  });

  it('is NOT ready when policy is missing a version', () => {
    fs.writeFileSync(
      path.join(tmpDir, 'moderation-policy.yaml'),
      'executionMode: collect-all\n'
    );
    const cfg = loadConfig(true);
    expect(cfg.ready).toBe(false);
    expect(cfg.errors.join(' ')).toMatch(/missing a string "version"/);
  });
});
