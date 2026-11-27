/** data-model.md `email_tokens.type`. */
export type EmailTokenType = 'verify_email' | 'reset_password';

const HOUR_MS = 3_600_000;

/** Vigencia: verificación 24 h, recuperación 1 h (spec, Supuestos). */
export function tokenTtlMs(type: EmailTokenType): number {
  return type === 'verify_email' ? 24 * HOUR_MS : HOUR_MS;
}

/** data-model.md `email_tokens.expires_at`. */
export function expiresAtFor(type: EmailTokenType, now: Date): Date {
  return new Date(now.getTime() + tokenTtlMs(type));
}

export type TokenState = 'ok' | 'expired' | 'used';

/** `email_tokens.used_at`: un solo uso. El token vence exactamente en `expiresAt`. */
export function checkToken(token: { expiresAt: Date; usedAt: Date | null }, now: Date): TokenState {
  if (token.usedAt) return 'used';
  return now.getTime() >= token.expiresAt.getTime() ? 'expired' : 'ok';
}

/** FR-020: reenvíos de correo limitados a 3 por hora. */
export const RESEND_LIMIT = 3;
export const RESEND_WINDOW_SECONDS = 3600;
