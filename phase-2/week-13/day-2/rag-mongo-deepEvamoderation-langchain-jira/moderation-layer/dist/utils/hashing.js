"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.sha256 = sha256;
exports.normalizedHash = normalizedHash;
const crypto_1 = __importDefault(require("crypto"));
/**
 * Hashing utilities (architecture utils/hashing.ts).
 * Used for safe audit correlation and the jailbreak abuse counter — we key on a
 * hash of the content, never storing the raw content itself.
 */
function sha256(input) {
    return crypto_1.default.createHash('sha256').update(input, 'utf8').digest('hex');
}
/** Normalize then hash, so trivially different repeats share a key. */
function normalizedHash(input) {
    const normalized = input.trim().toLowerCase().replace(/\s+/g, ' ');
    return sha256(normalized);
}
//# sourceMappingURL=hashing.js.map