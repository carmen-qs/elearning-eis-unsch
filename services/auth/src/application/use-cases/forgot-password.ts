import { normalizeEmail } from '../../domain/email-normalizer.js';
import type { Deps, RequestContext } from './deps.js';
import { issueEmailTokenSafely } from './issue-email-token.js';
import { enforceMailLimit } from './rate-limit.js';

/**
 * US4: solicita el enlace de recuperación. Responde igual exista o no la cuenta (FR-014) y emite un
 * token nuevo que invalida los anteriores.
 */
export async function forgotPassword(
  deps: Deps,
  input: RequestContext & { email: string },
): Promise<void> {
  const email = normalizeEmail(input.email);
  await enforceMailLimit(deps, 'reset_password', email, input.ip);

  const user = await deps.users.findByEmail(email);
  await deps.audit.record({
    type: 'password_reset_requested',
    userId: user?.id ?? null,
    ip: input.ip,
    requestId: input.requestId,
  });
  if (!user) return;
  await issueEmailTokenSafely(deps, user, 'reset_password', input.requestId);
}
