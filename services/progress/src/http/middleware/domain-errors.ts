import type { ErrorRequestHandler } from 'express';
import { AppError } from '@eis/shared';
import { DomainError } from '../../domain/errors.js';

const STATUS: Record<string, number> = {
  NOT_FOUND: 404,
  NO_ACCESS: 403,
  VIDEO_NOT_AVAILABLE: 409,
  VIDEO_PROCESSING: 409,
  LESSON_HAS_VIDEO: 409,
  VALIDATION_ERROR: 400,
  SERVICE_UNAVAILABLE: 503,
};

export const mapDomainErrors: ErrorRequestHandler = (err, _req, _res, next) => {
  if (err instanceof DomainError) {
    return next(new AppError(err.message, STATUS[err.code] ?? 400, err.code, err.details));
  }
  next(err);
};
