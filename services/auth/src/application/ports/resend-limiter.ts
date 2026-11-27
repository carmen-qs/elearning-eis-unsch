export type LimitResult = { allowed: true } | { allowed: false; retryAfterSeconds: number };

/** Límite de 3 solicitudes por hora por clave (FR-020). Cada llamada cuenta una solicitud. */
export interface ResendLimiter {
  hit(key: string): Promise<LimitResult>;
}
