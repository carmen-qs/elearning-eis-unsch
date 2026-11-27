import type { Deps } from './deps.js';

/**
 * research R-14: las sesiones que caducaron por TTL en Redis dejan su fila de historial abierta.
 * Se cierran con `sessions.end_reason` = `expired` y `sessions.ended_at` = ahora. Si la sesión
 * desapareció por el límite de 2 sesiones (marca de expulsión), el motivo es `limit_exceeded`:
 * con inicios simultáneos esta conciliación puede adelantarse al cierre que hace quien expulsa.
 */
export async function reconcileExpiredSessions(deps: Deps, userId: string): Promise<void> {
  const open = await deps.sessionHistory.findOpenByUser(userId);
  const alive = await Promise.all(open.map((r) => deps.sessions.exists(userId, r.id)));
  const stale = open.filter((_, i) => !alive[i]).map((r) => r.id);
  if (stale.length === 0) return;

  const evictedFlags = await Promise.all(stale.map((id) => deps.sessions.wasEvicted(userId, id)));
  const evicted = stale.filter((_, i) => evictedFlags[i]);
  const expired = stale.filter((_, i) => !evictedFlags[i]);
  const now = deps.clock.now();
  if (evicted.length > 0) await deps.sessionHistory.close(evicted, 'limit_exceeded', now);
  if (expired.length > 0) await deps.sessionHistory.close(expired, 'expired', now);
}
