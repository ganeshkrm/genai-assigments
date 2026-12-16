import fs from 'fs';
import path from 'path';
import yaml from 'js-yaml';
import { Request, Response, NextFunction } from 'express';
import { DecisionAction } from '../types/findings';
import { logger } from '../utils/logger';

/**
 * Token / payload / rate limit policy + token counting (Phase 06).
 *
 * Architecture requirements:
 *  - Actual token counter (deterministic, swappable adapter).
 *  - Limits kept in versioned configuration, not hard-coded (§Phase 06).
 *  - Oversized input -> 413 / policy block; boundary behavior is policy-defined.
 *
 * Env overrides (operational / test): TOKEN_MAX_INPUT, MAX_REQUEST_BYTES,
 * RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS.
 */

export interface TokenPolicy {
  version: string;
  maxInputTokens: number;
  tokenizer: string;
  charsPerToken: number;
  boundaryInclusive: boolean;
  maxRequestBytes: number;
  rateLimit: { windowMs: number; maxRequests: number };
  timeoutBudgetMs: number;
}

const DEFAULTS: TokenPolicy = {
  version: '0.0.0',
  maxInputTokens: 20000,
  tokenizer: 'heuristic-v1',
  charsPerToken: 4,
  boundaryInclusive: true,
  maxRequestBytes: 1048576,
  rateLimit: { windowMs: 60000, maxRequests: 100 },
  timeoutBudgetMs: 5000,
};

let cached: TokenPolicy | null = null;

function numEnv(name: string): number | undefined {
  const v = process.env[name];
  if (v === undefined) return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

export function loadTokenPolicy(force = false): TokenPolicy {
  if (cached && !force) return cached;

  const dir = path.resolve(process.env.CONFIG_DIR || './config');
  const file = path.join(dir, process.env.TOKEN_POLICY_FILE || 'token-policy.yaml');

  let fromFile: Partial<TokenPolicy> = {};
  try {
    const doc = yaml.load(fs.readFileSync(file, 'utf8')) as Record<string, unknown> | null;
    if (doc && typeof doc === 'object') {
      fromFile = doc as Partial<TokenPolicy>;
    }
  } catch {
    logger.warn({ file }, 'token-policy not loaded; using safe defaults');
  }

  const rl = (fromFile.rateLimit as TokenPolicy['rateLimit']) || DEFAULTS.rateLimit;

  const policy: TokenPolicy = {
    version: typeof fromFile.version === 'string' ? fromFile.version : DEFAULTS.version,
    maxInputTokens:
      numEnv('TOKEN_MAX_INPUT') ??
      (typeof fromFile.maxInputTokens === 'number' ? fromFile.maxInputTokens : DEFAULTS.maxInputTokens),
    tokenizer: typeof fromFile.tokenizer === 'string' ? fromFile.tokenizer : DEFAULTS.tokenizer,
    charsPerToken:
      typeof fromFile.charsPerToken === 'number' && fromFile.charsPerToken > 0
        ? fromFile.charsPerToken
        : DEFAULTS.charsPerToken,
    boundaryInclusive:
      typeof fromFile.boundaryInclusive === 'boolean'
        ? fromFile.boundaryInclusive
        : DEFAULTS.boundaryInclusive,
    maxRequestBytes:
      numEnv('MAX_REQUEST_BYTES') ??
      (typeof fromFile.maxRequestBytes === 'number' ? fromFile.maxRequestBytes : DEFAULTS.maxRequestBytes),
    rateLimit: {
      windowMs: numEnv('RATE_LIMIT_WINDOW_MS') ?? (typeof rl.windowMs === 'number' ? rl.windowMs : DEFAULTS.rateLimit.windowMs),
      maxRequests: numEnv('RATE_LIMIT_MAX') ?? (typeof rl.maxRequests === 'number' ? rl.maxRequests : DEFAULTS.rateLimit.maxRequests),
    },
    timeoutBudgetMs:
      typeof fromFile.timeoutBudgetMs === 'number' ? fromFile.timeoutBudgetMs : DEFAULTS.timeoutBudgetMs,
  };

  cached = policy;
  return policy;
}

export function resetTokenPolicyCache(): void {
  cached = null;
}

/**
 * Deterministic token count. Heuristic adapter: ceil(chars / charsPerToken).
 * Swap this for a real target-LLM tokenizer in production (same interface).
 */
export function countTokens(content: string, policy: TokenPolicy = loadTokenPolicy()): number {
  if (content.length === 0) return 0;
  return Math.ceil(content.length / policy.charsPerToken);
}

export interface TokenValidation {
  tokenCount: number;
  maxInputTokens: number;
  valid: boolean;
  recommendedAction: DecisionAction;
}

export function validateTokens(
  content: string,
  policy: TokenPolicy = loadTokenPolicy()
): TokenValidation {
  const tokenCount = countTokens(content, policy);
  const valid = policy.boundaryInclusive
    ? tokenCount <= policy.maxInputTokens
    : tokenCount < policy.maxInputTokens;
  return {
    tokenCount,
    maxInputTokens: policy.maxInputTokens,
    valid,
    recommendedAction: valid ? 'ALLOW' : 'BLOCK',
  };
}

/**
 * Middleware: enforce the input token limit on /moderate. Over limit => 413
 * (oversized model request; §6.4 maps 413 -> BLOCK).
 */
export function enforceInputTokenLimit(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const content = (req.body ?? {}).content;
  if (typeof content !== 'string') {
    next();
    return;
  }
  const result = validateTokens(content);
  if (!result.valid) {
    logger.warn(
      { requestId: req.requestId, tokenCount: result.tokenCount, maxInputTokens: result.maxInputTokens },
      'Input token limit exceeded'
    );
    res.status(413).json({
      requestId: req.requestId,
      error: 'BLOCK',
      reason: 'INPUT_TOKENS_EXCEEDED',
    });
    return;
  }
  next();
}
