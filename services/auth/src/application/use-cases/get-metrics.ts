import type { Deps } from './deps.js';
import { requireDirector } from './require-director.js';

/** RF-21: métricas de usuarios para la Dirección. */
export async function getMetrics(deps: Deps, input: { actorId: string }) {
  await requireDirector(deps, input.actorId);
  return deps.metrics.summary(deps.clock.now());
}
