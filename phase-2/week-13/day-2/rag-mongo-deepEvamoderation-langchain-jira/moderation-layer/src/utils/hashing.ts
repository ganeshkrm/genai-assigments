import crypto from 'crypto';

/**
 * Hashing utilities (architecture utils/hashing.ts).
 * Used for safe audit correlation and the jailbreak abuse counter — we key on a
 * hash of the content, never storing the raw content itself.
 */
export function sha256(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

/** Normalize then hash, so trivially different repeats share a key. */
export function normalizedHash(input: string): string {
  const normalized = input.trim().toLowerCase().replace(/\s+/g, ' ');
  return sha256(normalized);
}
