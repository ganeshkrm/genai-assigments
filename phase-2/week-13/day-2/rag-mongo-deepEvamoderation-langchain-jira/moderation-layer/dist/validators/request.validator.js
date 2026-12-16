"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getValidationConfig = getValidationConfig;
exports.buildModerationSchema = buildModerationSchema;
exports.fieldsFromZodError = fieldsFromZodError;
exports.validateModerationRequest = validateModerationRequest;
const zod_1 = require("zod");
const config_loader_1 = require("../utils/config-loader");
const DEFAULTS = {
    minContentLength: 1,
    maxContentLength: 50000,
    maxConversationIdLength: 200,
    allowedMetadataFields: ['channel', 'locale'],
    maxMetadataValueLength: 200,
    applicationIdPattern: '^[A-Za-z0-9_-]{1,64}$',
};
function getValidationConfig() {
    const policy = (0, config_loader_1.loadConfig)().policy;
    const rv = policy?.requestValidation || {};
    return {
        minContentLength: rv.minContentLength ?? DEFAULTS.minContentLength,
        maxContentLength: rv.maxContentLength ?? DEFAULTS.maxContentLength,
        maxConversationIdLength: rv.maxConversationIdLength ?? DEFAULTS.maxConversationIdLength,
        allowedMetadataFields: rv.allowedMetadataFields ?? DEFAULTS.allowedMetadataFields,
        maxMetadataValueLength: rv.maxMetadataValueLength ?? DEFAULTS.maxMetadataValueLength,
        applicationIdPattern: rv.applicationIdPattern ?? DEFAULTS.applicationIdPattern,
    };
}
/** Build the moderation request zod schema from the current config. */
function buildModerationSchema(cfg = getValidationConfig()) {
    // Metadata: only allowed keys, string values of bounded length, no nesting.
    const metadataShape = {};
    for (const field of cfg.allowedMetadataFields) {
        metadataShape[field] = zod_1.z
            .string()
            .max(cfg.maxMetadataValueLength)
            .optional();
    }
    const metadataSchema = zod_1.z.object(metadataShape).strict();
    return zod_1.z
        .object({
        content: zod_1.z
            .string({ invalid_type_error: 'content must be a string', required_error: 'content is required' })
            .min(cfg.minContentLength)
            .max(cfg.maxContentLength),
        applicationId: zod_1.z
            .string()
            .regex(new RegExp(cfg.applicationIdPattern))
            .optional(),
        conversationId: zod_1.z
            .string()
            .max(cfg.maxConversationIdLength)
            .optional(),
        metadata: metadataSchema.optional(),
    })
        .strict(); // reject unexpected / dangerous nested top-level structures
}
/** Collect the offending field names from a ZodError (safe, no raw values). */
function fieldsFromZodError(err) {
    const fields = new Set();
    for (const issue of err.issues) {
        if (issue.path.length > 0) {
            fields.add(issue.path.join('.'));
        }
        if (issue.code === 'unrecognized_keys') {
            for (const key of issue.keys) {
                fields.add(issue.path.length ? `${issue.path.join('.')}.${key}` : key);
            }
        }
    }
    return [...fields];
}
/** Middleware: validate the moderation request body. */
function validateModerationRequest(req, res, next) {
    // Content-type guard: a JSON endpoint requires application/json.
    const ct = req.headers['content-type'];
    if (ct && !ct.toLowerCase().includes('application/json')) {
        res.status(415).json({
            requestId: req.requestId,
            error: 'UNSUPPORTED_MEDIA_TYPE',
        });
        return;
    }
    const schema = buildModerationSchema();
    const result = schema.safeParse(req.body);
    if (!result.success) {
        res.status(400).json({
            requestId: req.requestId,
            error: 'INVALID_REQUEST',
            fields: fieldsFromZodError(result.error),
        });
        return;
    }
    // Replace body with the parsed, stripped-safe value for downstream stages.
    req.body = result.data;
    next();
}
//# sourceMappingURL=request.validator.js.map