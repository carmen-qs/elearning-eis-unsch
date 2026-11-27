export const MIN_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 128;

export type PasswordCheck = { ok: true } | { ok: false; reason: 'too_short' | 'too_long' };

/** Spec (Supuestos): mínimo de 10 caracteres, sin otras reglas de composición. */
export function validatePassword(password: string): PasswordCheck {
  if (password.length < MIN_PASSWORD_LENGTH) return { ok: false, reason: 'too_short' };
  if (password.length > MAX_PASSWORD_LENGTH) return { ok: false, reason: 'too_long' };
  return { ok: true };
}
