import { Router, Request, Response } from 'express';
import { authMiddleware } from '../middleware/auth.middleware';
import { requireRoles, ROLES } from '../middleware/rbac.middleware';
import { validateOutputStructure, OutputContract } from '../validators/output-schema.validator';

/**
 * Output schema & code validation route (architecture §Phase 19).
 *
 * POST /api/v1/validate/output — ensure machine-consumed output is structurally
 * safe before it is used. Generated code is scanned, never executed.
 */
export const outputValidationRouter = Router();

const CONTRACTS: OutputContract[] = ['json', 'code', 'text'];

outputValidationRouter.post(
  '/validate/output',
  authMiddleware,
  requireRoles(ROLES.USER),
  (req: Request, res: Response) => {
    const body = (req.body ?? {}) as {
      originalRequestId?: unknown;
      contract?: unknown;
      output?: unknown;
      schemaId?: unknown;
      schema?: unknown;
    };

    if (typeof body.contract !== 'string' || !CONTRACTS.includes(body.contract as OutputContract)) {
      res.status(400).json({
        requestId: req.requestId,
        error: 'INVALID_REQUEST',
        fields: ['contract'],
        allowed: CONTRACTS,
      });
      return;
    }
    if (!('output' in body)) {
      res.status(400).json({ requestId: req.requestId, error: 'INVALID_REQUEST', fields: ['output'] });
      return;
    }

    const result = validateOutputStructure({
      contract: body.contract as OutputContract,
      output: body.output,
      schemaId: typeof body.schemaId === 'string' ? body.schemaId : null,
      schema: body.schema && typeof body.schema === 'object' ? (body.schema as object) : null,
    });

    res.status(200).json({
      requestId: req.requestId,
      originalRequestId: typeof body.originalRequestId === 'string' ? body.originalRequestId : null,
      contract: body.contract,
      ...result,
    });
  }
);
