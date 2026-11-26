import { DomainError } from '../../domain/errors.js';
import { normalizeEmail } from '../../domain/email-normalizer.js';
import { checkToken } from '../../domain/email-token.js';
import type { Deps, RequestContext } from './deps.js';
import { issueEmailTokenSafely } from './issue-email-token.js';

const MSG_UNKNOWN = 'El enlace no es válido. Solicita uno nuevo.';
const MSG_USED = 'Este enlace ya fue usado. Si aún no puedes comprar, solicita uno nuevo.';
const MSG_EXPIRED = 'El enlace venció. Solicita uno nuevo.';

/** Verifica el correo con un token de un solo uso (FR-005). */
export async function verifyEmail(
  deps: Deps,
  input: RequestContext & { token: string },
): Promise<void> {
  const now = deps.clock.now();
  const record = await deps.emailTokens.findByHash(deps.opaque.hash(input.token), 'verify_email');
  if (!record) throw new DomainError('TOKEN_INVALID', MSG_UNKNOWN);

  const state = checkToken(record, now);
  if (state === 'used') throw new DomainError('TOKEN_INVALID', MSG_USED);
  if (state === 'expired') throw new DomainError('TOKEN_INVALID', MSG_EXPIRED);

  // Consumo atómico: si dos peticiones compiten, solo una gana.
  if (!(await deps.emailTokens.consume(record.id, now)))
    throw new DomainError('TOKEN_INVALID', MSG_USED);

  await deps.users.markEmailVerified(record.userId, now);
  await deps.audit.record({
    type: 'email_verified',
    userId: record.userId,
    ip: input.ip,
    requestId: input.requestId,
  });
}

/**
 * Reenvía el correo de verificación. Nunca revela si la cuenta existe: responde igual y el
 * límite (FR-020) cuenta también correos inexistentes.
 */
export async function resendVerification(
  deps: Deps,
  input: RequestContext & { email: string },
): Promise<void> {
  const email = normalizeEmail(input.email);
  const keys = [`verify_email:acct:${deps.opaque.hash(email)}`, `verify_email:ip:${input.ip}`];
  const results = await Promise.all(keys.map((k) => deps.resendLimiter.hit(k)));
  const blocked = results.filter((r) => !r.allowed);
  if (blocked.length > 0) {
    const retryAfterSeconds = Math.max(
      ...blocked.map((r) => (r.allowed ? 0 : r.retryAfterSeconds)),
    );
    throw new DomainError('RATE_LIMITED', 'Demasiadas solicitudes. Intenta más tarde.', {
      retryAfterSeconds,
    });
  }

  const user = await deps.users.findByEmail(email);
  if (!user || user.emailVerifiedAt) return;
  await issueEmailTokenSafely(deps, user, 'verify_email', input.requestId);
}
