import type { ErrorRequestHandler } from 'express';
import { AppError } from '@eis/shared';
import { DomainError } from '../../domain/errors.js';

const STATUS: Record<string, number> = {
  EMAIL_IN_USE: 409,
  NOT_FOUND: 404,
  FORBIDDEN: 403,
  TOKEN_INVALID: 410,
  INVALID_CREDENTIALS: 401,
  SESSION_CLOSED: 401,
  SESSION_EVICTED: 401,
  TOKEN_REUSED: 401,
  LOCKED: 429,
  RATE_LIMITED: 429,
  SERVICE_BUSY: 503,
  CATALOG_UNAVAILABLE: 503,
  // Spec 017 (contracts/auth-onboarding.md)
  ALREADY_TEACHER: 409,
  INVITATION_PENDING: 409,
  INVITATION_NOT_RESENDABLE: 409,
  INVITATION_NOT_PENDING: 409,
  INVITATION_EMAIL_MISMATCH: 409,
  INVITATION_INVALID: 404,
  INVITATION_EXPIRED: 410,
  INVITATION_USED: 410,
  INVITATION_REVOKED: 410,
  LOGIN_REQUIRED: 401,
  WEAK_PASSWORD: 400,
  NOT_A_TEACHER: 409,
  TEACHER_HAS_ACTIVE_COURSES: 409,
  APPLICATION_PENDING: 409,
  REAPPLY_TOO_SOON: 409,
  APPLICATION_ALREADY_DECIDED: 409,
};

/** Traduce DomainError (sin dependencias de framework) a AppError para el middleware compartido. */
export const mapDomainErrors: ErrorRequestHandler = (err, _req, res, next) => {
  if (err instanceof DomainError) {
    const retryAfter = (err.details as { retryAfterSeconds?: number } | undefined)
      ?.retryAfterSeconds;
    if (retryAfter) res.setHeader('Retry-After', String(retryAfter));
    return next(new AppError(err.message, STATUS[err.code] ?? 400, err.code, err.details));
  }
  next(err);
};
