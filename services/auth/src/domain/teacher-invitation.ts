import { normalizeEmail } from './email-normalizer.js';

/** Spec 017 (US2, data-model.md §1.2 `TeacherInvitation`). */
export const INVITATION_TTL_DAYS = 7;
const DAY_MS = 86_400_000;

export type InvitationStatus = 'pending' | 'accepted' | 'revoked' | 'expired';

export function invitationExpiry(from: Date): Date {
  return new Date(from.getTime() + INVITATION_TTL_DAYS * DAY_MS);
}

/** Una pendiente vencida se muestra `expired` aunque el trabajo diario aún no la haya marcado. */
export function effectiveStatus(
  inv: { status: InvitationStatus; expiresAt: Date },
  now: Date,
): InvitationStatus {
  return inv.status === 'pending' && inv.expiresAt.getTime() <= now.getTime()
    ? 'expired'
    : inv.status;
}

/** Reenviar: `pending | expired → pending` con token y vencimiento nuevos. */
export function canResend(status: InvitationStatus): boolean {
  return status === 'pending' || status === 'expired';
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type InvitationInputResult =
  | { ok: true; name: string; email: string }
  | { ok: false; issues: Array<{ campo: string; motivo: string }> };

export function validateInvitationInput(input: {
  name: string;
  email: string;
}): InvitationInputResult {
  const name = input.name.trim();
  const email = normalizeEmail(input.email);
  const issues: Array<{ campo: string; motivo: string }> = [];
  if (name.length < 2 || name.length > 120)
    issues.push({ campo: 'name', motivo: 'El nombre debe tener entre 2 y 120 caracteres' });
  if (email.length > 254 || !EMAIL_RE.test(email))
    issues.push({ campo: 'email', motivo: 'Escribe un correo electrónico válido' });
  return issues.length > 0 ? { ok: false, issues } : { ok: true, name, email };
}

/** `ana.perez@x.pe` → `a•••••••z@x.pe`: la página pública no revela el correo completo. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  const local = email.slice(0, at);
  const domain = email.slice(at);
  if (local.length <= 2) return `${local[0] ?? ''}•${domain}`;
  return `${local[0]}${'•'.repeat(local.length - 2)}${local.at(-1)}${domain}`;
}
