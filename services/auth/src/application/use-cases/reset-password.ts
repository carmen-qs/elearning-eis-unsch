import { DomainError } from '../../domain/errors.js';
import type { Deps, RequestContext } from './deps.js';
import { assertTokenUsable, MSG_TOKEN_USED } from './email-token-checks.js';
import { assertPasswordPolicy } from './password-rules.js';

/**
 * US4: define una contraseña nueva con el token recibido (un solo uso, 1 h) y cierra todas las
 * sesiones de la cuenta (FR-015).
 */
export async function resetPassword(
  deps: Deps,
  input: RequestContext & { token: string; password: string },
): Promise<void> {
  assertPasswordPolicy(input.password);

  const now = deps.clock.now();
  const record = assertTokenUsable(
    await deps.emailTokens.findByHash(deps.opaque.hash(input.token), 'reset_password'),
    now,
  );

  // El hash se calcula ANTES de consumir el token: si la cola de argon2 está llena (SERVICE_BUSY)
  // el enlace no se gasta y la persona puede reintentar.
  const passwordHash = await deps.hasher.hash(input.password);

  if (!(await deps.emailTokens.consume(record.id, now))) {
    throw new DomainError('TOKEN_INVALID', MSG_TOKEN_USED);
  }
  await deps.users.updatePassword(record.userId, passwordHash);
  await deps.emailTokens.invalidateAll(record.userId, 'reset_password', now);

  const closed = await deps.sessions.revokeAll(record.userId);
  await deps.sessionHistory.close(closed, 'password_reset', now);

  await deps.audit.record({
    type: 'password_reset_done',
    userId: record.userId,
    ip: input.ip,
    requestId: input.requestId,
  });
}
