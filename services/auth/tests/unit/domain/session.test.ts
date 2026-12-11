// data-model.md: sessions.device (≤255), sessions.end_reason
import { describe, expect, it } from 'vitest';
import {
  ACCESS_TTL_SECONDS,
  MAX_DEVICE_LENGTH,
  REFRESH_TTL_SECONDS,
  SESSION_END_REASONS,
  SESSION_MAX_AGE_SECONDS,
  decodeRefreshToken,
  deviceLabel,
  encodeRefreshToken,
} from '../../../src/domain/session.js';

const uid = '11111111-1111-4111-8111-111111111111';
const sid = '22222222-2222-4222-8222-222222222222';

describe('vigencias', () => {
  it('acceso 15 min, refresh 7 días y tope absoluto 30 días', () => {
    expect(ACCESS_TTL_SECONDS).toBe(900);
    expect(REFRESH_TTL_SECONDS).toBe(7 * 86400);
    expect(SESSION_MAX_AGE_SECONDS).toBe(30 * 86400);
  });

  it('motivos de cierre según el modelo de datos', () => {
    expect([...SESSION_END_REASONS]).toEqual([
      'logout',
      'limit_exceeded',
      'password_reset',
      'expired',
      'token_reuse',
      'role_changed',
    ]);
  });
});

describe('deviceLabel', () => {
  it('prefiere el nombre dado por el cliente', () => {
    expect(deviceLabel('Mozilla/5.0', '  Mi laptop ')).toBe('Mi laptop');
  });
  it('usa el User-Agent si no hay nombre', () => {
    expect(deviceLabel('Mozilla/5.0 (X11)', undefined)).toBe('Mozilla/5.0 (X11)');
  });
  it('usa un texto por defecto si no hay nada', () => {
    expect(deviceLabel(undefined, undefined)).toBe('Dispositivo desconocido');
    expect(deviceLabel('   ', '')).toBe('Dispositivo desconocido');
  });
  it('trunca a 255 caracteres', () => {
    expect(MAX_DEVICE_LENGTH).toBe(255);
    expect(deviceLabel('a'.repeat(400), undefined)).toHaveLength(255);
  });
});

describe('refresh token compuesto', () => {
  it('codifica y decodifica uid.sid.token', () => {
    const raw = encodeRefreshToken(uid, sid, 'abc_DEF-123');
    expect(raw).toBe(`${uid}.${sid}.abc_DEF-123`);
    expect(decodeRefreshToken(raw)).toEqual({ userId: uid, sid, token: 'abc_DEF-123' });
  });
  it('rechaza formatos inválidos', () => {
    for (const bad of [
      '',
      'abc',
      `${uid}.${sid}`,
      `x.${sid}.tok`,
      `${uid}.y.tok`,
      `${uid}.${sid}.a b`,
      `${uid}.${sid}.`,
    ]) {
      expect(decodeRefreshToken(bad)).toBeNull();
    }
  });
});

describe('deviceLabel: caracteres de control (hallazgo 12)', () => {
  it('elimina saltos de línea, tabulaciones y otros caracteres de control', () => {
    expect(deviceLabel('Mozilla/5.0\r\nX-Inyectado: 1\t\u0000\u001b[31m')).toBe(
      'Mozilla/5.0X-Inyectado: 1[31m',
    );
    expect(deviceLabel(null, 'Mi\u0007 laptop\u007f')).toBe('Mi laptop');
  });

  it('elimina las marcas de dirección de texto y los separadores de línea Unicode', () => {
    expect(deviceLabel(null, 'a\u202eb\u2028c\u200bd')).toBe('abcd');
  });

  it('si solo quedan caracteres de control usa el texto por defecto', () => {
    expect(deviceLabel('\u0000\u0001\n', '\t')).toBe('Dispositivo desconocido');
  });

  it('el límite de 255 se aplica después de limpiar', () => {
    expect(deviceLabel('\u0000'.repeat(300) + 'a'.repeat(300))).toHaveLength(255);
  });
});
