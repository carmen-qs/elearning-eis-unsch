import { DomainError } from '../../domain/errors.js';
import type { Deps } from './deps.js';

/**
 * FR-020: límite de 3 solicitudes por hora por cuenta y por IP para los correos de verificación y
 * de recuperación. Cuenta también los correos inexistentes (sin enumeración). Cada ámbito tiene
 * su propio cupo.
 */
export async function enforceMailLimit(
  deps: Deps,
  scope: 'verify_email' | 'reset_password',
  normalizedEmail: string,
  ip: string,
): Promise<void> {
  const keys = [`${scope}:acct:${deps.opaque.hash(normalizedEmail)}`, `${scope}:ip:${ip}`];
  const results = await Promise.all(keys.map((k) => deps.resendLimiter.hit(k)));
  const blocked = results.filter((r) => !r.allowed);
  if (blocked.length === 0) return;
  const retryAfterSeconds = Math.max(...blocked.map((r) => (r.allowed ? 0 : r.retryAfterSeconds)));
  throw new DomainError('RATE_LIMITED', 'Demasiadas solicitudes. Intenta más tarde.', {
    retryAfterSeconds,
  });
}

/** Hallazgo 6: limita `POST /register` por IP; cuenta cada intento, incluso con correo duplicado. */
export async function enforceRegisterLimit(deps: Deps, ip: string): Promise<void> {
  const res = await deps.registerLimiter.hit(`register:ip:${ip}`);
  if (res.allowed) return;
  throw new DomainError('RATE_LIMITED', 'Demasiadas solicitudes. Intenta más tarde.', {
    retryAfterSeconds: res.retryAfterSeconds,
  });
}
