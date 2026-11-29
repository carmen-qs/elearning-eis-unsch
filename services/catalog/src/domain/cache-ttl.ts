/**
 * TTL con jitter **hacia abajo** (80–100 % del base): ninguna entrada supera el TTL configurado
 * (SC-004) y no caducan todas a la vez (research R-01).
 */
export function jitteredTtlSeconds(
  baseSeconds: number,
  random: () => number = Math.random,
): number {
  const factor = 1 - 0.2 * Math.min(Math.max(random(), 0), 0.999999);
  return Math.max(1, Math.floor(baseSeconds * factor));
}
