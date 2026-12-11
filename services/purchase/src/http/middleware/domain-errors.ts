import type { ErrorRequestHandler } from 'express';
import { AppError } from '@eis/shared';
import { DomainError } from '../../domain/errors.js';

const STATUS: Record<string, number> = {
  NOT_FOUND: 404,
  COUPON_NOT_FOUND: 409,
  COUPON_INACTIVE: 409,
  COUPON_NOT_STARTED: 409,
  COUPON_EXPIRED: 409,
  COUPON_EXHAUSTED: 409,
  COUPON_CODE_TAKEN: 409,
  ALREADY_ENROLLED: 409,
  COURSE_NOT_AVAILABLE: 409,
  PURCHASE_PENDING: 409,
  REQUEST_IN_PROGRESS: 409,
  IDEMPOTENCY_KEY_REUSED: 409,
  PAYMENT_TOKEN_REUSED: 409,
  PAYMENT_TOKEN_MISMATCH: 409,
  PURCHASE_NOT_PENDING: 409,
  COURSE_NOT_PAID: 422,
  COURSE_NOT_FREE: 422,
  ACCESS_WINDOW_NOT_STARTED: 422,
  ACCESS_WINDOW_CLOSED: 422,
  RATE_LIMITED: 429,
  VALIDATION_ERROR: 400,
  SERVICE_UNAVAILABLE: 503,
};

/** Traduce DomainError (sin framework) a AppError para el middleware compartido. */
export const mapDomainErrors: ErrorRequestHandler = (err, _req, res, next) => {
  if (err instanceof DomainError) {
    const retryAfter = (err.details as { retryAfterSeconds?: number } | undefined)
      ?.retryAfterSeconds;
    if (retryAfter) res.setHeader('Retry-After', String(retryAfter));
    return next(new AppError(err.message, STATUS[err.code] ?? 400, err.code, err.details));
  }
  next(err);
};
