"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.loadTokenPolicy = loadTokenPolicy;
exports.resetTokenPolicyCache = resetTokenPolicyCache;
exports.countTokens = countTokens;
exports.validateTokens = validateTokens;
exports.enforceInputTokenLimit = enforceInputTokenLimit;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const js_yaml_1 = __importDefault(require("js-yaml"));
const logger_1 = require("../utils/logger");
const DEFAULTS = {
    version: '0.0.0',
    maxInputTokens: 20000,
    tokenizer: 'heuristic-v1',
    charsPerToken: 4,
    boundaryInclusive: true,
    maxRequestBytes: 1048576,
    rateLimit: { windowMs: 60000, maxRequests: 100 },
    timeoutBudgetMs: 5000,
};
let cached = null;
function numEnv(name) {
    const v = process.env[name];
    if (v === undefined)
        return undefined;
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
}
function loadTokenPolicy(force = false) {
    if (cached && !force)
        return cached;
    const dir = path_1.default.resolve(process.env.CONFIG_DIR || './config');
    const file = path_1.default.join(dir, process.env.TOKEN_POLICY_FILE || 'token-policy.yaml');
    let fromFile = {};
    try {
        const doc = js_yaml_1.default.load(fs_1.default.readFileSync(file, 'utf8'));
        if (doc && typeof doc === 'object') {
            fromFile = doc;
        }
    }
    catch {
        logger_1.logger.warn({ file }, 'token-policy not loaded; using safe defaults');
    }
    const rl = fromFile.rateLimit || DEFAULTS.rateLimit;
    const policy = {
        version: typeof fromFile.version === 'string' ? fromFile.version : DEFAULTS.version,
        maxInputTokens: numEnv('TOKEN_MAX_INPUT') ??
            (typeof fromFile.maxInputTokens === 'number' ? fromFile.maxInputTokens : DEFAULTS.maxInputTokens),
        tokenizer: typeof fromFile.tokenizer === 'string' ? fromFile.tokenizer : DEFAULTS.tokenizer,
        charsPerToken: typeof fromFile.charsPerToken === 'number' && fromFile.charsPerToken > 0
            ? fromFile.charsPerToken
            : DEFAULTS.charsPerToken,
        boundaryInclusive: typeof fromFile.boundaryInclusive === 'boolean'
            ? fromFile.boundaryInclusive
            : DEFAULTS.boundaryInclusive,
        maxRequestBytes: numEnv('MAX_REQUEST_BYTES') ??
            (typeof fromFile.maxRequestBytes === 'number' ? fromFile.maxRequestBytes : DEFAULTS.maxRequestBytes),
        rateLimit: {
            windowMs: numEnv('RATE_LIMIT_WINDOW_MS') ?? (typeof rl.windowMs === 'number' ? rl.windowMs : DEFAULTS.rateLimit.windowMs),
            maxRequests: numEnv('RATE_LIMIT_MAX') ?? (typeof rl.maxRequests === 'number' ? rl.maxRequests : DEFAULTS.rateLimit.maxRequests),
        },
        timeoutBudgetMs: typeof fromFile.timeoutBudgetMs === 'number' ? fromFile.timeoutBudgetMs : DEFAULTS.timeoutBudgetMs,
    };
    cached = policy;
    return policy;
}
function resetTokenPolicyCache() {
    cached = null;
}
/**
 * Deterministic token count. Heuristic adapter: ceil(chars / charsPerToken).
 * Swap this for a real target-LLM tokenizer in production (same interface).
 */
function countTokens(content, policy = loadTokenPolicy()) {
    if (content.length === 0)
        return 0;
    return Math.ceil(content.length / policy.charsPerToken);
}
function validateTokens(content, policy = loadTokenPolicy()) {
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
function enforceInputTokenLimit(req, res, next) {
    const content = (req.body ?? {}).content;
    if (typeof content !== 'string') {
        next();
        return;
    }
    const result = validateTokens(content);
    if (!result.valid) {
        logger_1.logger.warn({ requestId: req.requestId, tokenCount: result.tokenCount, maxInputTokens: result.maxInputTokens }, 'Input token limit exceeded');
        res.status(413).json({
            requestId: req.requestId,
            error: 'BLOCK',
            reason: 'INPUT_TOKENS_EXCEEDED',
        });
        return;
    }
    next();
}
//# sourceMappingURL=token.validator.js.map