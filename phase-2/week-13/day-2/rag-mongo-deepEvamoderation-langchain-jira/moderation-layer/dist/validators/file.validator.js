"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.loadFilePolicy = loadFilePolicy;
exports.resetFilePolicyCache = resetFilePolicyCache;
exports.maxFileBytes = maxFileBytes;
exports.safeGeneratedFilename = safeGeneratedFilename;
exports.isUnsafeFilename = isUnsafeFilename;
exports.sniffType = sniffType;
exports.scanForMalware = scanForMalware;
exports.validateFileBuffer = validateFileBuffer;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const crypto_1 = __importDefault(require("crypto"));
const js_yaml_1 = __importDefault(require("js-yaml"));
const logger_1 = require("../utils/logger");
const DEFAULTS = {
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
let cached = null;
function loadFilePolicy(force = false) {
    if (cached && !force)
        return cached;
    const dir = path_1.default.resolve(process.env.CONFIG_DIR || './config');
    const file = path_1.default.join(dir, process.env.FILE_POLICY_FILE || 'file-policy.yaml');
    let fromFile = {};
    try {
        const doc = js_yaml_1.default.load(fs_1.default.readFileSync(file, 'utf8'));
        if (doc && typeof doc === 'object')
            fromFile = doc;
    }
    catch {
        logger_1.logger.warn({ file }, 'file-policy not loaded; using safe defaults');
    }
    cached = { ...DEFAULTS, ...fromFile };
    return cached;
}
function resetFilePolicyCache() {
    cached = null;
}
function maxFileBytes(policy = loadFilePolicy()) {
    return Math.floor(policy.maxFileSizeMB * 1024 * 1024);
}
/** Generate a safe, random filename (never trust client-provided names). */
function safeGeneratedFilename(ext) {
    const clean = /^\.[A-Za-z0-9]{1,8}$/.test(ext) ? ext : '';
    return `${crypto_1.default.randomUUID()}${clean}`;
}
/** True if the client filename attempts path traversal / contains separators. */
function isUnsafeFilename(originalName) {
    if (!originalName)
        return true;
    if (originalName.includes('\u0000'))
        return true;
    // Any directory separator or parent-dir token is unsafe.
    if (/[\\/]/.test(originalName))
        return true;
    if (originalName.split(/[\\/]/).includes('..'))
        return true;
    if (originalName.includes('..'))
        return true;
    return false;
}
/**
 * Detect content type from magic bytes. Returns a best-effort MIME string.
 * Text formats (txt/csv/json) have no signature; validated as text.
 */
function sniffType(buffer, ext) {
    const head = buffer.subarray(0, 8);
    // Binary signatures
    if (head.subarray(0, 4).toString('latin1') === '%PDF') {
        return { detectedType: 'application/pdf', isText: false };
    }
    if (head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04) {
        // ZIP container — docx (and other OOXML) are zip-based.
        return {
            detectedType: ext === '.docx'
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
        if (ext === '.json')
            return { detectedType: 'application/json', isText: true };
        if (ext === '.csv')
            return { detectedType: 'text/csv', isText: true };
        return { detectedType: 'text/plain', isText: true };
    }
    return { detectedType: 'application/octet-stream', isText: false };
}
/** MalwareScanner adapter hook (architecture §3.2). Default: no scanner -> clean. */
function scanForMalware(_buffer) {
    // Plug an approved malware scanner here in production. Absent one, we return
    // clean but record that no scan was performed (fail-open is a policy choice;
    // a high-risk app should fail closed when no scanner is configured).
    return { clean: true, scanner: 'none' };
}
/**
 * Validate an uploaded file buffer against policy. `ext` is the lowercased
 * extension derived from the (already path-sanitized) client filename.
 */
function validateFileBuffer(buffer, ext, policy = loadFilePolicy()) {
    // Empty / corrupt
    if (!buffer || buffer.length === 0) {
        return { valid: false, detectedType: 'unknown', recommendedAction: 'BLOCK', reason: 'EMPTY_FILE' };
    }
    const { detectedType, isText } = sniffType(buffer, ext);
    // Magic-byte vs extension consistency (spoofed type detection).
    if (policy.requireMagicByteValidation) {
        const expected = {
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
//# sourceMappingURL=file.validator.js.map