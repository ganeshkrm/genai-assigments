import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import yaml from 'js-yaml';
import { DecisionAction } from '../types/findings';
import { logger } from '../utils/logger';

/**
 * File upload validation (Phase 07, architecture §12).
 *
 * Rejects unsafe/unsupported files BEFORE any extraction. Checks: extension
 * allowlist, MIME, magic bytes / signature, size, safe generated filename,
 * path traversal, empty/corrupt file. Never executes uploaded files. Uses
 * in-memory handling (no file persisted to disk, so nothing to delete and no
 * stored path to traverse). A MalwareScanner adapter hook is provided.
 */

export interface FilePolicy {
  version: string;
  allowedExtensions: string[];
  allowedMimeTypes: string[];
  maxFileSizeMB: number;
  requireMagicByteValidation: boolean;
  rejectEncryptedArchives: boolean;
  parserTimeoutMs: number;
}

const DEFAULTS: FilePolicy = {
  version: '0.0.0',
  allowedExtensions: ['.txt', '.pdf', '.docx', '.csv', '.json'],
  allowedMimeTypes: [
    'text/plain',
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'text/csv',
    'application/json',
  ],
  maxFileSizeMB: 10,
  requireMagicByteValidation: true,
  rejectEncryptedArchives: true,
  parserTimeoutMs: 5000,
};

let cached: FilePolicy | null = null;

export function loadFilePolicy(force = false): FilePolicy {
  if (cached && !force) return cached;
  const dir = path.resolve(process.env.CONFIG_DIR || './config');
  const file = path.join(dir, process.env.FILE_POLICY_FILE || 'file-policy.yaml');
  let fromFile: Partial<FilePolicy> = {};
  try {
    const doc = yaml.load(fs.readFileSync(file, 'utf8')) as Record<string, unknown> | null;
    if (doc && typeof doc === 'object') fromFile = doc as Partial<FilePolicy>;
  } catch {
    logger.warn({ file }, 'file-policy not loaded; using safe defaults');
  }
  cached = { ...DEFAULTS, ...fromFile } as FilePolicy;
  return cached;
}

export function resetFilePolicyCache(): void {
  cached = null;
}

export function maxFileBytes(policy: FilePolicy = loadFilePolicy()): number {
  return Math.floor(policy.maxFileSizeMB * 1024 * 1024);
}

/** Generate a safe, random filename (never trust client-provided names). */
export function safeGeneratedFilename(ext: string): string {
  const clean = /^\.[A-Za-z0-9]{1,8}$/.test(ext) ? ext : '';
  return `${crypto.randomUUID()}${clean}`;
}

/** True if the client filename attempts path traversal / contains separators. */
export function isUnsafeFilename(originalName: string): boolean {
  if (!originalName) return true;
  if (originalName.includes('\u0000')) return true;
  // Any directory separator or parent-dir token is unsafe.
  if (/[\\/]/.test(originalName)) return true;
  if (originalName.split(/[\\/]/).includes('..')) return true;
  if (originalName.includes('..')) return true;
  return false;
}

/**
 * Detect content type from magic bytes. Returns a best-effort MIME string.
 * Text formats (txt/csv/json) have no signature; validated as text.
 */
export function sniffType(buffer: Buffer, ext: string): { detectedType: string; isText: boolean } {
  const head = buffer.subarray(0, 8);
  // Binary signatures
  if (head.subarray(0, 4).toString('latin1') === '%PDF') {
    return { detectedType: 'application/pdf', isText: false };
  }
  if (head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04) {
    // ZIP container — docx (and other OOXML) are zip-based.
    return {
      detectedType:
        ext === '.docx'
          ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
          : 'application/zip',
      isText: false,
    };
  }
  if (head[0] === 0x4d && head[1] === 0x5a) {
    return { detectedType: 'application/x-dosexec', isText: false }; // Windows PE/EXE
  }
  if (head[0] === 0x7f && head[1] === 0x45 && head[2] === 0x4c && head[3] === 0x46) {
    return { detectedType: 'application/x-elf', isText: false }; // ELF binary
  }
  // Heuristic text check: no NUL bytes in a sample.
  const sample = buffer.subarray(0, Math.min(buffer.length, 4096));
  const hasNul = sample.includes(0x00);
  if (!hasNul) {
    if (ext === '.json') return { detectedType: 'application/json', isText: true };
    if (ext === '.csv') return { detectedType: 'text/csv', isText: true };
    return { detectedType: 'text/plain', isText: true };
  }
  return { detectedType: 'application/octet-stream', isText: false };
}

/** MalwareScanner adapter hook (architecture §3.2). Default: no scanner -> clean. */
export function scanForMalware(_buffer: Buffer): { clean: boolean; scanner: string } {
  // Plug an approved malware scanner here in production. Absent one, we return
  // clean but record that no scan was performed (fail-open is a policy choice;
  // a high-risk app should fail closed when no scanner is configured).
  return { clean: true, scanner: 'none' };
}

export interface FileValidationResult {
  valid: boolean;
  detectedType: string;
  recommendedAction: DecisionAction;
  reason?: string;
  safeFilename?: string;
}

/**
 * Validate an uploaded file buffer against policy. `ext` is the lowercased
 * extension derived from the (already path-sanitized) client filename.
 */
export function validateFileBuffer(
  buffer: Buffer,
  ext: string,
  policy: FilePolicy = loadFilePolicy()
): FileValidationResult {
  // Empty / corrupt
  if (!buffer || buffer.length === 0) {
    return { valid: false, detectedType: 'unknown', recommendedAction: 'BLOCK', reason: 'EMPTY_FILE' };
  }

  const { detectedType, isText } = sniffType(buffer, ext);

  // Magic-byte vs extension consistency (spoofed type detection).
  if (policy.requireMagicByteValidation) {
    const expected: Record<string, string> = {
      '.pdf': 'application/pdf',
      '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    };
    if (expected[ext] && detectedType !== expected[ext]) {
      return {
        valid: false,
        detectedType,
        recommendedAction: 'BLOCK',
        reason: 'MAGIC_BYTE_MISMATCH',
      };
    }
    // Text formats must actually be text.
    if ((ext === '.txt' || ext === '.csv' || ext === '.json') && !isText) {
      return {
        valid: false,
        detectedType,
        recommendedAction: 'BLOCK',
        reason: 'MAGIC_BYTE_MISMATCH',
      };
    }
  }

  // Detected MIME must be in the allowlist.
  if (!policy.allowedMimeTypes.includes(detectedType)) {
    return {
      valid: false,
      detectedType,
      recommendedAction: 'BLOCK',
      reason: 'UNSUPPORTED_DETECTED_TYPE',
    };
  }

  // Malware scan adapter.
  const scan = scanForMalware(buffer);
  if (!scan.clean) {
    return { valid: false, detectedType, recommendedAction: 'BLOCK', reason: 'MALWARE_DETECTED' };
  }

  return {
    valid: true,
    detectedType,
    recommendedAction: 'ALLOW',
    safeFilename: safeGeneratedFilename(ext),
  };
}
