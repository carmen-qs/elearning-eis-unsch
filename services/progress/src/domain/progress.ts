/** Una clase se completa al ver el 90 % o más (RF-15). */
export const COMPLETION_RATIO = 0.9;

/** Entero en [0, duración]: una posición mayor que la clase se recorta (DA-007). */
export function clampPosition(position: number, durationSeconds: number): number {
  if (!Number.isFinite(position)) throw new RangeError('La posición debe ser un número');
  return Math.min(Math.max(Math.floor(position), 0), Math.max(durationSeconds, 0));
}

export function isCompleted(positionSeconds: number, durationSeconds: number): boolean {
  return durationSeconds > 0 && positionSeconds >= COMPLETION_RATIO * durationSeconds;
}

/** Avance del curso: clases completadas sobre el total, entero 0–100 (DA-004). */
export function progressPct(completedLessons: number, totalLessons: number): number {
  if (totalLessons <= 0) return 0;
  return Math.min(100, Math.floor((completedLessons * 100) / totalLessons));
}

/** El curso se considera terminado al llegar al porcentaje mínimo (100 si el curso no define uno). */
export function meetsMinimum(pct: number, minProgressPct: number | null): boolean {
  return pct >= (minProgressPct ?? 100);
}

/** Acceso: sin vencimiento, o antes de que venza. */
export function hasAccess(expiresAt: Date | null, now: Date): boolean {
  return expiresAt === null || now < expiresAt;
}
