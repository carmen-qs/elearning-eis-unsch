import type { ErrorRequestHandler } from 'express';
import { AppError } from '@eis/shared';
import { DomainError } from '../../domain/errors.js';

const STATUS: Record<string, number> = {
  NOT_FOUND: 404,
  FORBIDDEN: 403,
  CAPTIONS_NOT_FAILED: 409,
  NO_ACCESS: 403,
  ASSISTANT_NOT_READY: 409,
  RATE_LIMITED: 429,
  VALIDATION_ERROR: 400,
  SERVICE_UNAVAILABLE: 503,
};

export const mapDomainErrors: ErrorRequestHandler = (err, _req, res, next) => {
  if (err instanceof DomainError) {
    const retryAfter = (err.details as { retryAfterSeconds?: number } | undefined)
      ?.retryAfterSeconds;
    if (retryAfter) res.setHeader('Retry-After', String(retryAfter));
    return next(new AppError(err.message, STATUS[err.code] ?? 400, err.code, err.details));
  }
  next(err);
};
