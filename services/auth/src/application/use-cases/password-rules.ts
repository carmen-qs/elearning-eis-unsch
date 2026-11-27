import { DomainError } from '../../domain/errors.js';
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  validatePassword,
} from '../../domain/password-policy.js';

/** Lanza VALIDATION_ERROR (en español) si la contraseña incumple la política. */
export function assertPasswordPolicy(password: string): void {
  if (!validatePassword(password).ok) {
    throw new DomainError(
      'VALIDATION_ERROR',
      `La contraseña debe tener entre ${MIN_PASSWORD_LENGTH} y ${MAX_PASSWORD_LENGTH} caracteres`,
    );
  }
}
