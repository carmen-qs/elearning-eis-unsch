/** Spec 015 (data-model §3.1): esperas tras cada fallo; al sexto, `failed` (solo un reintento manual lo reabre). */
export const RETRY_DELAYS_MS = [60_000, 300_000, 900_000, 3_600_000, 14_400_000] as const;
export const MAX_ATTEMPTS = 6;

export interface Schedule {
  status: 'pending' | 'failed';
  attempts: number;
  nextAttemptAt: Date;
}

export function afterFailure(attempts: number, now: Date): Schedule {
  const next = attempts + 1;
  if (next >= MAX_ATTEMPTS) return { status: 'failed', attempts: MAX_ATTEMPTS, nextAttemptAt: now };
  const delay = RETRY_DELAYS_MS[next - 1] ?? RETRY_DELAYS_MS[4];
  return { status: 'pending', attempts: next, nextAttemptAt: new Date(now.getTime() + delay) };
}

/** Cuota del proveedor agotada (o 429): se aplaza sin contar como intento. */
export function deferUntil(attempts: number, at: Date): Schedule {
  return { status: 'pending', attempts, nextAttemptAt: at };
}
