import type { Deps } from './deps.js';

/**
 * research R-14: las sesiones que caducaron por TTL en Redis dejan su fila de historial abierta.
 * Se cierran con `sessions.end_reason` = `expired` y `sessions.ended_at` = ahora.
 */
export async function reconcileExpiredSessions(deps: Deps, userId: string): Promise<void> {
  const open = await deps.sessionHistory.findOpenByUser(userId);
  const alive = await Promise.all(open.map((r) => deps.sessions.exists(userId, r.id)));
  const stale = open.filter((_, i) => !alive[i]).map((r) => r.id);
  if (stale.length > 0) await deps.sessionHistory.close(stale, 'expired', deps.clock.now());
}
