import { DomainError } from '../../domain/errors.js';
import { normalizeEmail } from '../../domain/email-normalizer.js';
import { validateName } from '../../domain/user.js';
import { validatePassword } from '../../domain/password-policy.js';
import type { Deps } from './deps.js';

export interface DirectorSeed {
  name: string;
  email: string;
  password: string;
}

/**
 * US7: crea la primera cuenta Dirección al arrancar (la única forma de obtener ese rol sin
 * otra Dirección). Idempotente; sin variables solo advierte. Nunca registra la contraseña.
 */
export async function seedDirector(deps: Deps, seed: DirectorSeed | undefined): Promise<void> {
  if (!seed) {
    deps.logger.warn(
      {},
      'No hay cuenta de Dirección configurada (SEED_DIRECTOR_*): nadie podrá asignar roles',
    );
    return;
  }
  if (await deps.users.hasDirector()) return;

  const name = validateName(seed.name);
  if (!name.ok || !validatePassword(seed.password).ok) {
    deps.logger.warn(
      {},
      'SEED_DIRECTOR_* no es válido (nombre o contraseña): no se creó la Dirección',
    );
    return;
  }

  const email = normalizeEmail(seed.email);
  const now = deps.clock.now();
  const existing = await deps.users.findByEmail(email);
  if (existing) {
    // La cuenta ya existía (p. ej. se registró antes): se promueve sin tocar su contraseña.
    await deps.users.updateRole(existing.id, 'director');
    await deps.users.markEmailVerified(existing.id, now);
    deps.logger.warn({ userId: existing.id }, 'Cuenta existente promovida a Dirección');
    return;
  }
  try {
    await deps.users.create({
      name: name.value,
      email,
      passwordHash: await deps.hasher.hash(seed.password),
      role: 'director',
      emailVerifiedAt: now,
    });
  } catch (err) {
    // Otra réplica arrancó a la vez y ganó la carrera: el resultado es el mismo.
    if (err instanceof DomainError && err.code === 'EMAIL_IN_USE') return;
    throw err;
  }
}
