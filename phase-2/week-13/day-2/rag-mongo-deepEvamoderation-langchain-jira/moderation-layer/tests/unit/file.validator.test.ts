import path from 'path';
import {
  validateFileBuffer,
  isUnsafeFilename,
  sniffType,
  safeGeneratedFilename,
  loadFilePolicy,
  resetFilePolicyCache,
} from '../../src/validators/file.validator';

describe('Phase 07 — file validator', () => {
  const ORIGINAL_ENV = { ...process.env };

  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    process.env.CONFIG_DIR = path.resolve(__dirname, '../../config');
    resetFilePolicyCache();
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
    resetFilePolicyCache();
  });

  const PDF = Buffer.from('%PDF-1.7\n...content...');
  const EXE = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03]); // MZ header
  const DOCX = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]); // PK zip
  const TXT = Buffer.from('hello world, this is plain text');

  it('valid PDF -> ALLOW application/pdf', () => {
    const r = validateFileBuffer(PDF, '.pdf');
    expect(r.valid).toBe(true);
    expect(r.detectedType).toBe('application/pdf');
    expect(r.recommendedAction).toBe('ALLOW');
  });

  it('.exe renamed .pdf -> BLOCK (magic byte mismatch)', () => {
    const r = validateFileBuffer(EXE, '.pdf');
    expect(r.valid).toBe(false);
    expect(r.recommendedAction).toBe('BLOCK');
    expect(r.reason).toBe('MAGIC_BYTE_MISMATCH');
  });

  it('valid docx (zip) -> ALLOW', () => {
    const r = validateFileBuffer(DOCX, '.docx');
    expect(r.valid).toBe(true);
    expect(r.detectedType).toMatch(/wordprocessingml/);
  });

  it('plain text .txt -> ALLOW text/plain', () => {
    const r = validateFileBuffer(TXT, '.txt');
    expect(r.valid).toBe(true);
    expect(r.detectedType).toBe('text/plain');
  });

  it('binary content in a .txt -> BLOCK', () => {
    const binary = Buffer.from([0x00, 0x01, 0x02, 0x00]);
    const r = validateFileBuffer(binary, '.txt');
    expect(r.valid).toBe(false);
    expect(r.recommendedAction).toBe('BLOCK');
  });

  it('empty file -> BLOCK EMPTY_FILE', () => {
    const r = validateFileBuffer(Buffer.alloc(0), '.pdf');
    expect(r.valid).toBe(false);
    expect(r.reason).toBe('EMPTY_FILE');
  });

  it('sniffType detects EXE', () => {
    expect(sniffType(EXE, '.pdf').detectedType).toBe('application/x-dosexec');
  });

  it('isUnsafeFilename flags path traversal', () => {
    expect(isUnsafeFilename('../../test.pdf')).toBe(true);
    expect(isUnsafeFilename('..\\..\\test.pdf')).toBe(true);
    expect(isUnsafeFilename('sub/dir/test.pdf')).toBe(true);
    expect(isUnsafeFilename('report.pdf')).toBe(false);
  });

  it('safeGeneratedFilename never reuses the client name', () => {
    const name = safeGeneratedFilename('.pdf');
    expect(name).toMatch(/\.pdf$/);
    expect(name).not.toContain('..');
  });

  it('loads policy values', () => {
    const p = loadFilePolicy(true);
    expect(p.allowedExtensions).toContain('.pdf');
    expect(p.maxFileSizeMB).toBe(10);
  });
});
