"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.uploadSingleFile = uploadSingleFile;
const multer_1 = __importStar(require("multer"));
const file_validator_1 = require("../validators/file.validator");
const logger_1 = require("../utils/logger");
/**
 * Upload middleware (Phase 07).
 *
 * Uses in-memory storage so uploaded bytes are NEVER written to disk or
 * executed, and there is no temp path to traverse. A single `file` field is
 * accepted, bounded by the configured max size. Oversized uploads -> 413.
 */
function uploadSingleFile(req, res, next) {
    const policy = (0, file_validator_1.loadFilePolicy)();
    const upload = (0, multer_1.default)({
        storage: multer_1.default.memoryStorage(),
        limits: { fileSize: (0, file_validator_1.maxFileBytes)(policy), files: 1 },
    }).single('file');
    upload(req, res, (err) => {
        if (err instanceof multer_1.MulterError) {
            if (err.code === 'LIMIT_FILE_SIZE') {
                logger_1.logger.warn({ requestId: req.requestId }, 'Upload rejected: file too large');
                res.status(413).json({ requestId: req.requestId, error: 'BLOCK', reason: 'FILE_TOO_LARGE' });
                return;
            }
            res.status(400).json({ requestId: req.requestId, error: 'INVALID_REQUEST', reason: err.code });
            return;
        }
        if (err) {
            next(err);
            return;
        }
        next();
    });
}
//# sourceMappingURL=upload.middleware.js.map