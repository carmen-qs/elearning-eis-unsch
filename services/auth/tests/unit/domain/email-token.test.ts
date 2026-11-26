// data-model.md: email_tokens.type, email_tokens.expires_at, email_tokens.used_at
import { describe, expect, it } from 'vitest';
import {
  RESEND_LIMIT,
  RESEND_WINDOW_SECONDS,
  checkToken,
  expiresAtFor,
  tokenTtlMs,
} from '../../../src/domain/email-token.js';
import { MAX_NAME_LENGTH, validateName } from '../../../src/domain/user.js';

const t0 = new Date('2026-01-01T00:00:00Z');
const H = 3_600_000;

describe('vigencia del token de correo', () => {
  it('verificación vence en 24 h y recuperación en 1 h', () => {
    expect(tokenTtlMs('verify_email')).toBe(24 * H);
    expect(tokenTtlMs('reset_password')).toBe(1 * H);
    expect(expiresAtFor('verify_email', t0).toISOString()).toBe('2026-01-02T00:00:00.000Z');
    expect(expiresAtFor('reset_password', t0).toISOString()).toBe('2026-01-01T01:00:00.000Z');
  });

  it('límite de reenvíos: 3 por hora', () => {
    expect(RESEND_LIMIT).toBe(3);
    expect(RESEND_WINDOW_SECONDS).toBe(3600);
  });
});

describe('checkToken', () => {
  const base = { expiresAt: new Date(t0.getTime() + 24 * H), usedAt: null };

  it('un token vigente y sin usar es válido', () => {
    expect(checkToken(base, t0)).toBe('ok');
  });

  it('vence exactamente en expiresAt', () => {
    expect(checkToken(base, new Date(base.expiresAt.getTime() - 1))).toBe('ok');
    expect(checkToken(base, base.expiresAt)).toBe('expired');
  });

  it('un token usado no sirve aunque esté vigente (un solo uso)', () => {
    expect(checkToken({ ...base, usedAt: t0 }, t0)).toBe('used');
  });

  it('si está usado y vencido, informa que fue usado', () => {
    expect(checkToken({ expiresAt: t0, usedAt: t0 }, new Date(t0.getTime() + H))).toBe('used');
  });
});

describe('validateName (data-model.md users.name)', () => {
  it('rechaza vacío o solo espacios', () => {
    expect(validateName('')).toEqual({ ok: false, reason: 'empty' });
    expect(validateName('   ')).toEqual({ ok: false, reason: 'empty' });
  });

  it('acepta hasta 120 caracteres y rechaza más', () => {
    expect(MAX_NAME_LENGTH).toBe(120);
    expect(validateName('a'.repeat(120))).toEqual({ ok: true, value: 'a'.repeat(120) });
    expect(validateName('a'.repeat(121))).toEqual({ ok: false, reason: 'too_long' });
  });

  it('devuelve el nombre sin espacios sobrantes', () => {
    expect(validateName('  Ana Pérez ')).toEqual({ ok: true, value: 'Ana Pérez' });
  });
});
