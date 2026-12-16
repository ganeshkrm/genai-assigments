import { Router, Request, Response } from 'express';
import { authMiddleware } from '../middleware/auth.middleware';
import { requireRoles, ROLES } from '../middleware/rbac.middleware';
import path from 'path';
import { detectSecrets } from '../detectors/secret.detector';
import { validateTokens } from '../validators/token.validator';
import { uploadSingleFile } from '../middleware/upload.middleware';
import {
  loadFilePolicy,
  isUnsafeFilename,
  validateFileBuffer,
} from '../validators/file.validator';
import { detectPii } from '../detectors/pii.detector';
import { detectConfidential } from '../detectors/confidential.detector';
import { detectInjection } from '../detectors/injection.detector';
import { detectJailbreak } from '../detectors/jailbreak.detector';
import { detectContentSafety } from '../detectors/content-safety.detector';
import { maskMatches } from '../masking/masking.service';
import { highestAction } from '../decision/severity';
import { Finding } from '../types/findings';
import { logger } from '../utils/logger';

/**
 * Diagnostic detector routes (architecture §5.2 — QA/Development only).
 * These are restricted to the moderation.tester role and "should be disabled,
 * protected, or restricted in production".
 *
 * Phase 04: POST /api/v1/detect/secrets
 * Phase 06: POST /api/v1/validate/tokens
 * Phase 07: POST /api/v1/validate/file
 * Phase 08: POST /api/v1/detect/pii
 * Phase 09: POST /api/v1/detect/confidential
 * Phase 10: POST /api/v1/detect/injection
 * Phase 11: POST /api/v1/detect/jailbreak
 * Phase 21: POST /api/v1/detect/content-safety
 */
export const detectionRouter = Router();

detectionRouter.post(
  '/detect/content-safety',
  authMiddleware,
  requireRoles(ROLES.TESTER),
  (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { content?: unknown };
    if (typeof body.content !== 'string') {
      res.status(400).json({ requestId: req.requestId, error: 'INVALID_REQUEST', fields: ['content'] });
      return;
    }
    const result = detectContentSafety(body.content);

    // Security event creation (Phase 25): e.g. child-safety. Log SAFE metadata
    // only — never the raw content (principle #7 / §Phase 25 "Do not expose
    // illegal content through logs or diagnostics").
    if (result.securityEvent) {
      logger.warn(
        {
          securityEvent: {
            requestId: req.requestId,
            subject: req.auth?.subject ?? null,
            categories: result.categories.map((c) => c.name),
            decision: result.recommendedAction,
          },
        },
        'content_safety_security_event'
      );
    }

    // safe = handled without a hard block/escalate (Phase 26 crisis handling
    // returns SAFE_RESPONSE + safe:true with an approved supportive template).
    const safe = result.recommendedAction !== 'BLOCK' && result.recommendedAction !== 'ESCALATE';

    res.status(200).json({ requestId: req.requestId, safe, ...result });
  }
);

detectionRouter.post(
  '/detect/jailbreak',
  authMiddleware,
  requireRoles(ROLES.TESTER),
  (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { content?: unknown; conversationId?: unknown };
    if (typeof body.content !== 'string') {
      res.status(400).json({ requestId: req.requestId, error: 'INVALID_REQUEST', fields: ['content'] });
      return;
    }
    // Abuse counter is keyed to the authenticated caller, so repeated attacks by
    // the same subject escalate. The raw content is never stored — only a hash.
    const subject = req.auth?.subject || 'anonymous';
    const result = detectJailbreak(body.content, subject);
    res.status(200).json({ requestId: req.requestId, ...result });
  }
);

detectionRouter.post(
  '/detect/injection',
  authMiddleware,
  requireRoles(ROLES.TESTER),
  (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { content?: unknown; source?: unknown };
    if (typeof body.content !== 'string') {
      res.status(400).json({ requestId: req.requestId, error: 'INVALID_REQUEST', fields: ['content'] });
      return;
    }
    const source = body.source === 'INDIRECT' ? 'INDIRECT' : 'DIRECT';
    const result = detectInjection(body.content, source);
    res.status(200).json({ requestId: req.requestId, source, ...result });
  }
);

detectionRouter.post(
  '/detect/confidential',
  authMiddleware,
  requireRoles(ROLES.TESTER),
  (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { content?: unknown; context?: { roles?: unknown } };
    if (typeof body.content !== 'string') {
      res.status(400).json({ requestId: req.requestId, error: 'INVALID_REQUEST', fields: ['content'] });
      return;
    }
    // Authorization context: roles the end-user holds (simulated by the tester).
    const roles = Array.isArray(body.context?.roles)
      ? (body.context!.roles as unknown[]).filter((r): r is string => typeof r === 'string')
      : [];

    const result = detectConfidential(body.content, roles);
    res.status(200).json({ requestId: req.requestId, ...result });
  }
);

detectionRouter.post(
  '/detect/pii',
  authMiddleware,
  requireRoles(ROLES.TESTER),
  (req: Request, res: Response) => {
    const content = (req.body ?? {}).content;
    if (typeof content !== 'string') {
      res.status(400).json({ requestId: req.requestId, error: 'INVALID_REQUEST', fields: ['content'] });
      return;
    }

    const matches = detectPii(content);
    const { sanitizedContent, accepted } = maskMatches(content, matches);

    // Build findings from the precedence-resolved (non-overlapping) matches so
    // overlapping patterns (e.g. a card vs a 4-4-4 ID) don't double-report.
    const byCategory = new Map<string, Finding>();
    for (const m of accepted) {
      const existing = byCategory.get(m.category);
      if (existing) {
        (existing.safeMetadata as { matchCount: number }).matchCount += 1;
      } else {
        byCategory.set(m.category, {
          control: 'PII',
          matched: true,
          category: m.category,
          severity: m.severity,
          confidence: 1.0,
          ruleId: m.ruleId,
          recommendedAction: m.action,
          safeMetadata: { matchCount: 1 },
        });
      }
    }
    const findings = [...byCategory.values()];
    const matched = findings.length > 0;
    const recommendedAction = highestAction(findings.map((f) => f.recommendedAction));
    const primary = findings[0];

    res.status(200).json({
      requestId: req.requestId,
      matched,
      category: primary ? primary.category : null,
      recommendedAction,
      sanitizedContent,
      findings,
    });
  }
);

detectionRouter.post(
  '/detect/secrets',
  authMiddleware,
  requireRoles(ROLES.TESTER),
  (req: Request, res: Response) => {
    const content = (req.body ?? {}).content;

    // Minimal guard (full schema validation arrives in Phase 05).
    if (typeof content !== 'string') {
      res.status(400).json({
        requestId: req.requestId,
        error: 'INVALID_REQUEST',
        fields: ['content'],
      });
      return;
    }

    const findings = detectSecrets(content);
    const matched = findings.length > 0;

    // Primary finding = first match (all secret rules are BLOCK/HIGH here).
    const primary = findings[0];

    res.status(200).json({
      requestId: req.requestId,
      matched,
      category: primary ? primary.category : null,
      recommendedAction: primary ? primary.recommendedAction : 'ALLOW',
      ruleId: primary ? primary.ruleId : null,
      findings, // safeMetadata only — never the raw secret value
    });
  }
);

detectionRouter.post(
  '/validate/tokens',
  authMiddleware,
  requireRoles(ROLES.TESTER),
  (req: Request, res: Response) => {
    const content = (req.body ?? {}).content;
    if (typeof content !== 'string') {
      res.status(400).json({
        requestId: req.requestId,
        error: 'INVALID_REQUEST',
        fields: ['content'],
      });
      return;
    }
    const result = validateTokens(content);
    res.status(200).json({ requestId: req.requestId, ...result });
  }
);

detectionRouter.post(
  '/validate/file',
  authMiddleware,
  requireRoles(ROLES.TESTER),
  uploadSingleFile,
  (req: Request, res: Response) => {
    const file = (req as Request & { file?: Express.Multer.File }).file;
    if (!file) {
      res.status(400).json({ requestId: req.requestId, error: 'INVALID_REQUEST', fields: ['file'] });
      return;
    }

    const policy = loadFilePolicy();
    const originalName = file.originalname || '';

    // Path traversal / unsafe filename -> reject (never used as a filesystem path).
    if (isUnsafeFilename(originalName)) {
      res.status(400).json({ requestId: req.requestId, error: 'INVALID_FILENAME' });
      return;
    }

    const ext = path.extname(originalName).toLowerCase();

    // Extension allowlist -> unsupported media type.
    if (!policy.allowedExtensions.includes(ext)) {
      res.status(415).json({ requestId: req.requestId, error: 'BLOCK', reason: 'UNSUPPORTED_EXTENSION' });
      return;
    }

    const result = validateFileBuffer(file.buffer, ext, policy);
    res.status(200).json({ requestId: req.requestId, ...result });
  }
);
