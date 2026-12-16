import { Router, Request, Response } from 'express';
import { authMiddleware } from '../middleware/auth.middleware';
import { requireRoles, ROLES } from '../middleware/rbac.middleware';
import {
  authorizeRagDocument,
  RagDocumentContext,
  RagUserContext,
} from '../rag/rag-access.service';
import {
  validateRetrievedContext,
  RetrievedChunk,
} from '../rag/retrieved-context.service';
import { validateGrounding, GroundingInput } from '../rag/groundedness.service';

/**
 * RAG guardrail routes (architecture §Phase 13+).
 *
 * The caller is the RAG application (authenticated with the moderation.user
 * role). The END-user's authorization context (tenantId, roles) travels in the
 * request body — mirroring the Phase 09 confidential-data pattern — because the
 * document access decision is about the end-user, not the service token.
 *
 * Phase 13: POST /api/v1/rag/authorize
 * Phase 14: POST /api/v1/rag/validate-context
 * Phase 15: POST /api/v1/rag/validate-grounding
 */
export const ragRouter = Router();

ragRouter.post(
  '/rag/authorize',
  authMiddleware,
  requireRoles(ROLES.USER),
  (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { user?: unknown; document?: unknown };

    const missing: string[] = [];
    if (!body.user || typeof body.user !== 'object') missing.push('user');
    if (!body.document || typeof body.document !== 'object') missing.push('document');
    if (missing.length > 0) {
      res.status(400).json({ requestId: req.requestId, error: 'INVALID_REQUEST', fields: missing });
      return;
    }

    const user = body.user as RagUserContext;
    const document = body.document as RagDocumentContext;

    // documentId + tenantId are the minimum required document metadata (§12).
    const docFields: string[] = [];
    if (typeof document.documentId !== 'string') docFields.push('document.documentId');
    if (typeof document.tenantId !== 'string') docFields.push('document.tenantId');
    if (docFields.length > 0) {
      res.status(400).json({ requestId: req.requestId, error: 'INVALID_REQUEST', fields: docFields });
      return;
    }

    const result = authorizeRagDocument(user, document);
    res.status(200).json({ requestId: req.requestId, ...result });
  }
);

ragRouter.post(
  '/rag/validate-context',
  authMiddleware,
  requireRoles(ROLES.USER),
  (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { query?: unknown; chunks?: unknown };

    if (!Array.isArray(body.chunks)) {
      res.status(400).json({ requestId: req.requestId, error: 'INVALID_REQUEST', fields: ['chunks'] });
      return;
    }

    const chunks = body.chunks as RetrievedChunk[];
    const subject = req.auth?.subject || 'rag';
    const result = validateRetrievedContext(chunks, subject);
    res.status(200).json({ requestId: req.requestId, ...result });
  }
);

ragRouter.post(
  '/rag/validate-grounding',
  authMiddleware,
  requireRoles(ROLES.USER),
  (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { response?: unknown; sources?: unknown };

    const missing: string[] = [];
    if (typeof body.response !== 'string') missing.push('response');
    if (!Array.isArray(body.sources)) missing.push('sources');
    if (missing.length > 0) {
      res.status(400).json({ requestId: req.requestId, error: 'INVALID_REQUEST', fields: missing });
      return;
    }

    const result = validateGrounding(body as unknown as GroundingInput);
    res.status(200).json({ requestId: req.requestId, ...result });
  }
);
