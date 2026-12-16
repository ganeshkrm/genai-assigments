import { Request, Response, NextFunction } from 'express';
import { z, ZodError } from 'zod';
import { loadConfig } from '../utils/config-loader';

/**
 * Request / schema validation (Phase 05).
 *
 * Architecture requirements:
 *  - Reject malformed or structurally unexpected requests BEFORE semantic
 *    processing (detectors, decision engine).
 *  - Validate: required content, type string, min/max length, allowed metadata
 *    fields, applicationId format, content type, and reject dangerous nested
 *    structures (via strict() on objects — unknown keys are rejected).
 *  - Failure shape: { requestId, error: "INVALID_REQUEST", fields: [...] } @ 400.
 *  - Limits are externalized (moderation-policy.yaml -> requestValidation),
 *    not hard-coded (principle #5).
 */

export interface ValidationConfig {
  minContentLength: number;
  maxContentLength: number;
  maxConversationIdLength: number;
  allowedMetadataFields: string[];
  maxMetadataValueLength: number;
  applicationIdPattern: string;
}

const DEFAULTS: ValidationConfig = {
  minContentLength: 1,
  maxContentLength: 50000,
  maxConversationIdLength: 200,
  allowedMetadataFields: ['channel', 'locale'],
  maxMetadataValueLength: 200,
  applicationIdPattern: '^[A-Za-z0-9_-]{1,64}$',
};

export function getValidationConfig(): ValidationConfig {
  const policy = loadConfig().policy as Record<string, unknown> | null;
  const rv = (policy?.requestValidation as Partial<ValidationConfig>) || {};
  return {
    minContentLength: rv.minContentLength ?? DEFAULTS.minContentLength,
    maxContentLength: rv.maxContentLength ?? DEFAULTS.maxContentLength,
    maxConversationIdLength:
      rv.maxConversationIdLength ?? DEFAULTS.maxConversationIdLength,
    allowedMetadataFields:
      rv.allowedMetadataFields ?? DEFAULTS.allowedMetadataFields,
    maxMetadataValueLength:
      rv.maxMetadataValueLength ?? DEFAULTS.maxMetadataValueLength,
    applicationIdPattern:
      rv.applicationIdPattern ?? DEFAULTS.applicationIdPattern,
  };
}

/** Build the moderation request zod schema from the current config. */
export function buildModerationSchema(cfg: ValidationConfig = getValidationConfig()) {
  // Metadata: only allowed keys, string values of bounded length, no nesting.
  const metadataShape: Record<string, z.ZodTypeAny> = {};
  for (const field of cfg.allowedMetadataFields) {
    metadataShape[field] = z
      .string()
      .max(cfg.maxMetadataValueLength)
      .optional();
  }
  const metadataSchema = z.object(metadataShape).strict();

  return z
    .object({
      content: z
        .string({ invalid_type_error: 'content must be a string', required_error: 'content is required' })
        .min(cfg.minContentLength)
        .max(cfg.maxContentLength),
      applicationId: z
        .string()
        .regex(new RegExp(cfg.applicationIdPattern))
        .optional(),
      conversationId: z
        .string()
        .max(cfg.maxConversationIdLength)
        .optional(),
      metadata: metadataSchema.optional(),
    })
    .strict(); // reject unexpected / dangerous nested top-level structures
}

/** Collect the offending field names from a ZodError (safe, no raw values). */
export function fieldsFromZodError(err: ZodError): string[] {
  const fields = new Set<string>();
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
export function validateModerationRequest(
  req: Request,
  res: Response,
  next: NextFunction
): void {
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
