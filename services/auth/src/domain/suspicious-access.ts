/** Ventana por defecto de FR-012 (configurable con `SUSPICIOUS_WINDOW_MINUTES`). */
export const DEFAULT_SUSPICIOUS_WINDOW_MS = 60 * 60 * 1000;

export interface GeoSession {
  id: string;
  /** País ISO 3166-1 alfa-2; null si la IP es privada o desconocida. */
  country: string | null;
  createdAt: Date;
}

/**
 * FR-012: devuelve los ids de las sesiones activas que chocan con `current`, es decir, las que
 * están en un país distinto dentro de la ventana. Sin país conocido en alguno de los dos lados no
 * hay conclusión, así que no marca. La regla solo marca: nunca bloquea al usuario.
 */
export function findConflictingSessions(
  current: GeoSession,
  others: GeoSession[],
  windowMs: number,
): string[] {
  if (!current.country) return [];
  return others
    .filter(
      (o) =>
        o.id !== current.id &&
        o.country !== null &&
        o.country !== current.country &&
        Math.abs(current.createdAt.getTime() - o.createdAt.getTime()) <= windowMs,
    )
    .map((o) => o.id);
}
