import { describe, expect, it } from 'vitest';
import {
  CODE_ALPHABET,
  canonicalContent,
  formatCode,
  normalizeCode,
} from '../../../src/domain/certificate.js';
import { contentHashOf } from '../../../src/application/content-hash.js';

const content = {
  code: 'EIS-ABCD-EFGH-JKLM',
  userId: '11111111-1111-4111-8111-111111111111',
  courseId: '22222222-2222-4222-8222-222222222222',
  userName: 'Ana Quispe',
  courseTitle: 'Algoritmos',
  teacherName: 'Dr. Pérez',
  completedAt: new Date('2026-12-01T10:00:00Z'),
  issuedAt: new Date('2026-12-01T10:00:05Z'),
};

describe('códigos', () => {
  it('formatCode usa el alfabeto sin ambiguos y el formato EIS-XXXX-XXXX-XXXX', () => {
    expect(formatCode([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])).toBe('EIS-ABCD-EFGH-JKLM');
    expect(formatCode(Array(12).fill(31))).toBe('EIS-9999-9999-9999');
    expect(() => formatCode([1, 2])).toThrow();
    expect(() => formatCode(Array(12).fill(32))).toThrow();
  });
  it('el alfabeto no contiene 0, O, 1 ni I', () => {
    expect(CODE_ALPHABET).toHaveLength(32);
    expect(new Set(CODE_ALPHABET).size).toBe(32);
    expect(CODE_ALPHABET).not.toMatch(/[01OI]/);
  });
  it('normalizeCode tolera minúsculas, espacios y guiones omitidos', () => {
    expect(normalizeCode(' eis-abcd-efgh-jklm ')).toBe('EIS-ABCD-EFGH-JKLM');
    expect(normalizeCode('EISABCDEFGHJKLM')).toBe('EIS-ABCD-EFGH-JKLM');
    expect(normalizeCode('eis abcd efgh jklm')).toBe('EIS-ABCD-EFGH-JKLM');
  });
  it('rechaza lo que no tiene la forma de un código', () => {
    for (const bad of [
      '',
      'EIS',
      'EIS-ABCD-EFGH',
      'XYZ-ABCD-EFGH-JKLM',
      'EIS-ABCD-EFGH-JKL0',
      'EIS-ABCD-EFGH-JKLMN',
      "EIS-ABCD'--EFGH",
    ]) {
      expect(normalizeCode(bad), bad).toBeNull();
    }
  });
});

describe('hash de contenido', () => {
  it('es determinista, de 64 hex y cambia con cualquier dato', () => {
    const h = contentHashOf(content);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(contentHashOf({ ...content })).toBe(h);
    for (const change of [
      { userName: 'Ana Quispe ' },
      { courseTitle: 'Otro' },
      { teacherName: 'X' },
      { code: 'EIS-AAAA-AAAA-AAAA' },
      { completedAt: new Date('2026-12-02T00:00:00Z') },
      { issuedAt: new Date('2026-12-02T00:00:00Z') },
      { userId: '33333333-3333-4333-8333-333333333333' },
    ]) {
      expect(contentHashOf({ ...content, ...change })).not.toBe(h);
    }
  });
  it('el texto canónico separa los campos sin ambigüedad', () => {
    expect(canonicalContent({ ...content, userName: 'A', courseTitle: 'BC' })).not.toBe(
      canonicalContent({ ...content, userName: 'AB', courseTitle: 'C' }),
    );
  });
});
