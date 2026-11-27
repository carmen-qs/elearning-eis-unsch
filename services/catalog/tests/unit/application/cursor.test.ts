import { describe, expect, it } from 'vitest';
import { decodeCursor, encodeCursor, isValidCursor } from '../../../src/application/cursor.js';

describe('cursor de paginación', () => {
  it('codifica y decodifica sin pérdida', () => {
    const key = { t: '2026-12-01T10:00:00.000Z', i: 'abc-123' };
    expect(decodeCursor(encodeCursor(key))).toEqual(key);
  });

  it('es opaco y apto para URL', () => {
    expect(encodeCursor({ t: '2026-12-01T10:00:00.000Z', i: 'x' })).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it.each([
    '',
    'basura',
    'e30',
    Buffer.from('{"t":1,"i":2}').toString('base64url'),
    Buffer.from('{"t":"no-fecha","i":"x"}').toString('base64url'),
  ])('un cursor inválido (%s) se rechaza con VALIDATION_ERROR', (c) => {
    expect(() => decodeCursor(c)).toThrowError(
      expect.objectContaining({ code: 'VALIDATION_ERROR' }),
    );
    expect(isValidCursor(c)).toBe(false);
  });
});
