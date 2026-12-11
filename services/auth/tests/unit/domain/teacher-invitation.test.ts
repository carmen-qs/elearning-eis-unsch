import { describe, expect, it } from 'vitest';
import {
  INVITATION_TTL_DAYS,
  canResend,
  effectiveStatus,
  invitationExpiry,
  maskEmail,
  validateInvitationInput,
} from '../../../src/domain/teacher-invitation.js';

// Spec 017 (US2, data-model.md §1.2 `TeacherInvitation`).

const now = new Date('2026-12-11T12:00:00Z');

describe('TeacherInvitation', () => {
  it('vence a los 7 días de crearse o reenviarse', () => {
    expect(INVITATION_TTL_DAYS).toBe(7);
    expect(invitationExpiry(now).toISOString()).toBe('2026-12-18T12:00:00.000Z');
  });

  it('estado efectivo: una pendiente vencida se muestra vencida', () => {
    const future = new Date(now.getTime() + 1000);
    const past = new Date(now.getTime() - 1000);
    expect(effectiveStatus({ status: 'pending', expiresAt: future }, now)).toBe('pending');
    expect(effectiveStatus({ status: 'pending', expiresAt: past }, now)).toBe('expired');
    expect(effectiveStatus({ status: 'pending', expiresAt: now }, now)).toBe('expired');
    expect(effectiveStatus({ status: 'accepted', expiresAt: past }, now)).toBe('accepted');
    expect(effectiveStatus({ status: 'revoked', expiresAt: future }, now)).toBe('revoked');
  });

  it('solo se reenvían las pendientes o vencidas', () => {
    expect(canResend('pending')).toBe(true);
    expect(canResend('expired')).toBe(true);
    expect(canResend('accepted')).toBe(false);
    expect(canResend('revoked')).toBe(false);
  });

  it('valida nombre (2–120) y correo', () => {
    expect(validateInvitationInput({ name: 'Ana Pérez', email: 'ana@unsch.edu.pe' })).toEqual({
      ok: true,
      name: 'Ana Pérez',
      email: 'ana@unsch.edu.pe',
    });
    expect(validateInvitationInput({ name: ' Jo ', email: ' ANA@Unsch.edu.pe ' })).toMatchObject({
      ok: true,
      name: 'Jo',
      email: 'ana@unsch.edu.pe',
    });
    const bad = validateInvitationInput({ name: 'A', email: 'no-es-correo' });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.issues.map((i) => i.campo).sort()).toEqual(['email', 'name']);
    expect(validateInvitationInput({ name: 'x'.repeat(121), email: 'a@b.pe' }).ok).toBe(false);
  });

  it('oculta el correo para la página pública', () => {
    expect(maskEmail('ana.perez@unsch.edu.pe')).toBe('a•••••••z@unsch.edu.pe');
    expect(maskEmail('ab@x.pe')).toBe('a•@x.pe');
  });
});
