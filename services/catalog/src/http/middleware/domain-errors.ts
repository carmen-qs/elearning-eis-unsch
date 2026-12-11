import type { ErrorRequestHandler } from 'express';
import { AppError } from '@eis/shared';
import { DomainError } from '../../domain/errors.js';

const STATUS: Record<string, number> = {
  NOT_FOUND: 404,
  FORBIDDEN: 403,
  NOT_ENROLLED: 403,
  REVIEW_EXISTS: 409,
  INVALID_STATE: 409,
  INVALID_TRANSITION: 409,
  COURSE_LOCKED: 409,
  EDIT_CONFLICT: 409,
  CHANGE_ALREADY_PENDING: 409,
  SYLLABUS_HAS_ENROLLMENTS: 409,
  CONFLICT: 409,
  COURSE_INCOMPLETE: 422,
  // Spec 015: subida de video
  VIDEO_TYPE: 422,
  VIDEO_TOO_LARGE: 422,
  VIDEO_TOO_LONG: 422,
  UPLOAD_INCOMPLETE: 422,
  UPLOAD_CLOSED: 409,
  VIDEO_PROCESSING: 409,
  // Spec 017: versión en borrador
  DRAFT_IN_REVIEW: 409,
  VALIDATION_ERROR: 400,
  SERVICE_UNAVAILABLE: 503,
  // Spec 017: transferencia
  SAME_TEACHER: 409,
  TARGET_NOT_TEACHER: 422,
  AUTH_UNAVAILABLE: 503,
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
