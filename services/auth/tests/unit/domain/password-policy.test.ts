import { describe, expect, it } from 'vitest';
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  validatePassword,
} from '../../../src/domain/password-policy.js';
import { DomainError } from '../../../src/domain/errors.js';

describe('validatePassword', () => {
  it('exige un mínimo de 10 caracteres', () => {
    expect(MIN_PASSWORD_LENGTH).toBe(10);
    expect(validatePassword('123456789')).toEqual({ ok: false, reason: 'too_short' });
    expect(validatePassword('1234567890')).toEqual({ ok: true });
  });

  it('no impone otras reglas de composición', () => {
    expect(validatePassword('aaaaaaaaaa')).toEqual({ ok: true });
  });

  it('rechaza contraseñas más largas que el máximo', () => {
    expect(validatePassword('a'.repeat(MAX_PASSWORD_LENGTH))).toEqual({ ok: true });
    expect(validatePassword('a'.repeat(MAX_PASSWORD_LENGTH + 1))).toEqual({
      ok: false,
      reason: 'too_long',
    });
  });
});

describe('DomainError', () => {
  it('lleva un código estable y un mensaje', () => {
    const err = new DomainError('EMAIL_IN_USE', 'El correo ya está en uso');
    expect(err).toBeInstanceOf(Error);
    expect(err.code).toBe('EMAIL_IN_USE');
    expect(err.message).toBe('El correo ya está en uso');
  });
});
