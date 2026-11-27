/** data-model.md `users.name`: no vacío, máximo 120 caracteres. */
export const MAX_NAME_LENGTH = 120;

export type NameCheck = { ok: true; value: string } | { ok: false; reason: 'empty' | 'too_long' };

export function validateName(raw: string): NameCheck {
  const value = raw.trim();
  if (value.length === 0) return { ok: false, reason: 'empty' };
  if (value.length > MAX_NAME_LENGTH) return { ok: false, reason: 'too_long' };
  return { ok: true, value };
}
