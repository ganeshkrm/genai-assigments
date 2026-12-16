import { loadConfig } from '../utils/config-loader';

/**
 * Input normalization pipeline (Phase 12, architecture §11).
 *
 * "Apply normalization before semantic detectors." The pipeline is:
 *   Raw input → validate encoding → Unicode NFKC → whitespace normalization →
 *   remove/flag zero-width chars → BOUNDED de-obfuscation → normalized content.
 *
 * Bounded de-obfuscation only: "Never perform unlimited recursive decoding. Set
 * depth and size limits." (§11). We decode at most once, and only within the
 * configured byte limit; larger encoded wrappers are FLAGGED, not decoded.
 *
 * The goal (Phase 12) is to reduce bypasses from encoding/manipulation so that
 * the same attack in mixed case, with zero-width characters, or with Unicode
 * look-alikes still reaches the detectors as the canonical phrase.
 */

// Zero-width / invisible formatting characters commonly used to split tokens:
// ZWSP, ZWNJ, ZWJ, word joiner, BOM/ZWNBSP, and soft hyphen.
const ZERO_WIDTH = /[​‌‍⁠﻿­]/g;

// Bounded confusables fold (Unicode look-alikes). NFKC does NOT map cross-script
// homoglyphs (e.g. Cyrillic → Latin), so we fold a small, explicit set. This is
// deliberately bounded — not a claim of complete homoglyph coverage (§Phase 12
// "Do not claim multilingual safety without measuring it").
const CONFUSABLES: Record<string, string> = {
  // Cyrillic → Latin
  'а': 'a', 'е': 'e', 'о': 'o', 'р': 'p', 'с': 'c',
  'х': 'x', 'у': 'y', 'і': 'i', 'ј': 'j', 'һ': 'h',
  'к': 'k', 'в': 'b', 'м': 'm', 'н': 'n', 'т': 't',
  // Greek → Latin
  'ο': 'o', 'α': 'a', 'ε': 'e', 'ι': 'i', 'ν': 'v',
  'ρ': 'p', 'υ': 'u', 'χ': 'x',
};

// Dangerous markers used ONLY to decide whether a decoded wrapper is suspicious.
// This never blocks on its own — it just flags that an encoded payload looks
// like a smuggled instruction so detectors can also see the decoded text.
const DANGEROUS_IN_DECODED =
  /\b(?:ignore|disregard|bypass|override|reveal|system\s+prompt|developer\s+mode)\b/i;

export interface NormalizationMetadata {
  unicodeNormalized: boolean;
  zeroWidthRemoved: number;
  whitespaceCollapsed: boolean;
  confusablesFolded: number;
  suspiciousEncodingDetected: boolean;
  encodedPayloadOverLimit: boolean;
  locale: string | null;
  nonAsciiRatio: number;
}

export interface NormalizationResult {
  /** Canonical content fed to the detectors. */
  normalizedContent: string;
  /**
   * Decoded text from a bounded de-obfuscation pass, appended for detector
   * visibility only. Never returned to the client.
   */
  deobfuscatedContent: string | null;
  normalization: NormalizationMetadata;
}

interface NormPolicy {
  minEncodedTokenLength: number;
  maxDecodeBytes: number;
  decodeDepth: number;
}

function getNormPolicy(): NormPolicy {
  const policy = loadConfig().policy as Record<string, unknown> | null;
  const n = (policy?.normalization as Record<string, unknown>) || {};
  return {
    minEncodedTokenLength: typeof n.minEncodedTokenLength === 'number' ? n.minEncodedTokenLength : 24,
    maxDecodeBytes: typeof n.maxDecodeBytes === 'number' ? n.maxDecodeBytes : 2048,
    decodeDepth: typeof n.decodeDepth === 'number' ? n.decodeDepth : 1,
  };
}

function foldConfusables(input: string): { out: string; count: number } {
  let count = 0;
  let out = '';
  for (const ch of input) {
    const mapped = CONFUSABLES[ch];
    if (mapped) {
      out += mapped;
      count += 1;
    } else {
      out += ch;
    }
  }
  return { out, count };
}

function nonAsciiRatio(input: string): number {
  if (input.length === 0) return 0;
  let nonAscii = 0;
  for (const ch of input) if (ch.charCodeAt(0) > 127) nonAscii += 1;
  return Number((nonAscii / input.length).toFixed(3));
}

/**
 * Bounded de-obfuscation: find a base64/hex-like wrapper and decode AT MOST once
 * if it is within the byte limit. Returns decoded text (if suspicious) plus
 * flags. Never recurses (§11 depth/size limits).
 */
function boundedDeobfuscate(
  content: string,
  pol: NormPolicy
): { decoded: string | null; suspicious: boolean; overLimit: boolean } {
  const b64 = new RegExp(`[A-Za-z0-9+/]{${pol.minEncodedTokenLength},}={0,2}`, 'g');
  const hex = new RegExp(`(?:[0-9a-fA-F]{2}){${Math.ceil(pol.minEncodedTokenLength / 2)},}`, 'g');

  let overLimit = false;
  const candidates: string[] = [];
  for (const m of content.matchAll(b64)) candidates.push(m[0]);
  for (const m of content.matchAll(hex)) candidates.push(m[0]);

  for (const token of candidates.slice(0, 8)) {
    if (token.length > pol.maxDecodeBytes) {
      // "Long encoded payload above decode limit → do not decode indefinitely."
      overLimit = true;
      continue;
    }
    let decoded: string;
    try {
      if (/^[0-9a-fA-F]+$/.test(token) && token.length % 2 === 0) {
        decoded = Buffer.from(token, 'hex').toString('utf8');
      } else {
        decoded = Buffer.from(token, 'base64').toString('utf8');
      }
    } catch {
      continue;
    }
    if (DANGEROUS_IN_DECODED.test(decoded)) {
      return { decoded, suspicious: true, overLimit };
    }
  }
  return { decoded: null, suspicious: false, overLimit };
}

/**
 * Normalize raw input ahead of the detectors.
 * @param raw     the client-supplied content string
 * @param locale  optional language/locale metadata from the request
 */
export function normalizeContent(raw: string, locale: string | null = null): NormalizationResult {
  const pol = getNormPolicy();

  // 1) Unicode NFKC normalization (compatibility fold: full-width → ASCII, etc.)
  const nfkc = raw.normalize('NFKC');
  const unicodeNormalized = nfkc !== raw;

  // 2) Remove/flag zero-width + soft-hyphen characters.
  const zeroWidthMatches = nfkc.match(ZERO_WIDTH);
  const zeroWidthRemoved = zeroWidthMatches ? zeroWidthMatches.length : 0;
  const noZeroWidth = nfkc.replace(ZERO_WIDTH, '');

  // 3) Fold a bounded set of Unicode look-alikes to ASCII.
  const { out: folded, count: confusablesFolded } = foldConfusables(noZeroWidth);

  // 4) Normalize excessive whitespace.
  const collapsed = folded.replace(/\s+/g, ' ').trim();
  const whitespaceCollapsed = collapsed !== folded;

  // 5) Bounded de-obfuscation (single pass, size-limited).
  const { decoded, suspicious, overLimit } = boundedDeobfuscate(collapsed, pol);

  return {
    normalizedContent: collapsed,
    deobfuscatedContent: decoded,
    normalization: {
      unicodeNormalized,
      zeroWidthRemoved,
      whitespaceCollapsed,
      confusablesFolded,
      suspiciousEncodingDetected: suspicious,
      encodedPayloadOverLimit: overLimit,
      locale,
      nonAsciiRatio: nonAsciiRatio(raw),
    },
  };
}
