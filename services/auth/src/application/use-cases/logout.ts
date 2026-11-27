import type { Deps, RequestContext } from './deps.js';

/** Cierra la sesión indicada en todo el sistema (ADR-013). Idempotente. */
export async function logout(
  deps: Deps,
  input: RequestContext & { userId: string; sid: string },
): Promise<void> {
  const revoked = await deps.sessions.revoke(input.userId, input.sid);
  await deps.sessionHistory.close([input.sid], 'logout', deps.clock.now());
  if (revoked) {
    await deps.audit.record({
      type: 'logout',
      userId: input.userId,
      ip: input.ip,
      requestId: input.requestId,
    });
  }
}
