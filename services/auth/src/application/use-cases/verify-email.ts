import { DomainError } from '../../domain/errors.js';
import { normalizeEmail } from '../../domain/email-normalizer.js';
import type { Deps, RequestContext } from './deps.js';
import { assertTokenUsable, MSG_TOKEN_USED } from './email-token-checks.js';
import { issueEmailTokenSafely } from './issue-email-token.js';
import { enforceMailLimit } from './rate-limit.js';

/** Verifica el correo con un token de un solo uso (FR-005). */
export async function verifyEmail(
  deps: Deps,
  input: RequestContext & { token: string },
): Promise<void> {
  const now = deps.clock.now();
  const record = assertTokenUsable(
    await deps.emailTokens.findByHash(deps.opaque.hash(input.token), 'verify_email'),
    now,
  );

  // Consumo atómico: si dos peticiones compiten, solo una gana.
  if (!(await deps.emailTokens.consume(record.id, now))) {
    throw new DomainError('TOKEN_INVALID', MSG_TOKEN_USED);
  }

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
  await enforceMailLimit(deps, 'verify_email', email, input.ip);

  const user = await deps.users.findByEmail(email);
  if (!user || user.emailVerifiedAt) return;
  await issueEmailTokenSafely(deps, user, 'verify_email', input.requestId);
}
