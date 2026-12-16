"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.outputValidationRouter = void 0;
const express_1 = require("express");
const auth_middleware_1 = require("../middleware/auth.middleware");
const rbac_middleware_1 = require("../middleware/rbac.middleware");
const output_schema_validator_1 = require("../validators/output-schema.validator");
/**
 * Output schema & code validation route (architecture §Phase 19).
 *
 * POST /api/v1/validate/output — ensure machine-consumed output is structurally
 * safe before it is used. Generated code is scanned, never executed.
 */
exports.outputValidationRouter = (0, express_1.Router)();
const CONTRACTS = ['json', 'code', 'text'];
exports.outputValidationRouter.post('/validate/output', auth_middleware_1.authMiddleware, (0, rbac_middleware_1.requireRoles)(rbac_middleware_1.ROLES.USER), (req, res) => {
    const body = (req.body ?? {});
    if (typeof body.contract !== 'string' || !CONTRACTS.includes(body.contract)) {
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
    const result = (0, output_schema_validator_1.validateOutputStructure)({
        contract: body.contract,
        output: body.output,
        schemaId: typeof body.schemaId === 'string' ? body.schemaId : null,
        schema: body.schema && typeof body.schema === 'object' ? body.schema : null,
    });
    res.status(200).json({
        requestId: req.requestId,
        originalRequestId: typeof body.originalRequestId === 'string' ? body.originalRequestId : null,
        contract: body.contract,
        ...result,
    });
});
//# sourceMappingURL=output-validation.routes.js.map