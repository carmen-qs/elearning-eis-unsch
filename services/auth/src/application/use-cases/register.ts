import { DomainError } from '../../domain/errors.js';
import { normalizeEmail } from '../../domain/email-normalizer.js';
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  validatePassword,
} from '../../domain/password-policy.js';
import { DEFAULT_ROLE } from '../../domain/role.js';
import { MAX_NAME_LENGTH, validateName } from '../../domain/user.js';
import type { UserRecord } from '../ports/user-repository.js';
import type { Deps, RequestContext } from './deps.js';
import { issueEmailTokenSafely } from './issue-email-token.js';

export interface RegisterInput extends RequestContext {
  name: string;
  email: string;
  password: string;
}

/** US1: registro público; siempre crea un estudiante sin correo verificado (FR-001, FR-016). */
export async function register(deps: Deps, input: RegisterInput): Promise<UserRecord> {
  const name = validateName(input.name);
  if (!name.ok) {
    throw new DomainError(
      'VALIDATION_ERROR',
      name.reason === 'empty'
        ? 'El nombre es obligatorio'
        : `El nombre no puede superar ${MAX_NAME_LENGTH} caracteres`,
    );
  }
  if (!validatePassword(input.password).ok) {
    throw new DomainError(
      'VALIDATION_ERROR',
      `La contraseña debe tener entre ${MIN_PASSWORD_LENGTH} y ${MAX_PASSWORD_LENGTH} caracteres`,
    );
  }

  const email = normalizeEmail(input.email);
  if (await deps.users.findByEmail(email))
    throw new DomainError('EMAIL_IN_USE', 'El correo ya está en uso');

  const passwordHash = await deps.hasher.hash(input.password);
  const user = await deps.users.create({
    name: name.value,
    email,
    passwordHash,
    role: DEFAULT_ROLE,
  });

  await deps.audit.record({
    type: 'register',
    userId: user.id,
    ip: input.ip,
    requestId: input.requestId,
  });
  await issueEmailTokenSafely(deps, user, 'verify_email', input.requestId);
  return user;
}
