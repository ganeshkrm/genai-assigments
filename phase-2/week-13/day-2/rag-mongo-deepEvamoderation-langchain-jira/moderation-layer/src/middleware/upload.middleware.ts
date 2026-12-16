import multer, { MulterError } from 'multer';
import { Request, Response, NextFunction } from 'express';
import { loadFilePolicy, maxFileBytes } from '../validators/file.validator';
import { logger } from '../utils/logger';

/**
 * Upload middleware (Phase 07).
 *
 * Uses in-memory storage so uploaded bytes are NEVER written to disk or
 * executed, and there is no temp path to traverse. A single `file` field is
 * accepted, bounded by the configured max size. Oversized uploads -> 413.
 */
export function uploadSingleFile(req: Request, res: Response, next: NextFunction): void {
  const policy = loadFilePolicy();
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxFileBytes(policy), files: 1 },
  }).single('file');

  upload(req, res, (err: unknown) => {
    if (err instanceof MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        logger.warn({ requestId: req.requestId }, 'Upload rejected: file too large');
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
