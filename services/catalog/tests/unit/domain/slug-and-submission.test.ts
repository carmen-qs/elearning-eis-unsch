import { describe, expect, it } from 'vitest';
import { buildSlug, randomSuffix, slugify } from '../../../src/domain/slug.js';
import {
  assertNoPending,
  assertPending,
  requireReason,
  type Submission,
} from '../../../src/domain/submission.js';

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

describe('slug (data-model.md courses.slug)', () => {
  it('slugify quita tildes, pasa a minúsculas y une con guiones', () => {
    expect(slugify('  Introducción a la Programación en C++ ')).toBe(
      'introduccion-a-la-programacion-en-c',
    );
    expect(slugify('Año Ñandú: ¿SQL?')).toBe('ano-nandu-sql');
  });

  it('buildSlug = título + guion + 6 caracteres, solo a-z0-9-', () => {
    const slug = buildSlug('Bases de Datos Relacionales', 'a1b2c3');
    expect(slug).toBe('bases-de-datos-relacionales-a1b2c3');
    expect(slug).toMatch(SLUG);
  });

  it('un título sin letras usa "curso" como base', () => {
    expect(buildSlug('¡¡¡???', 'a1b2c3')).toBe('curso-a1b2c3');
  });

  it('un título larguísimo no pasa de 120 caracteres', () => {
    const slug = buildSlug('palabra '.repeat(80), 'a1b2c3');
    expect(slug.length).toBeLessThanOrEqual(120);
    expect(slug).toMatch(SLUG);
  });

  it('el sufijo aleatorio tiene 6 caracteres válidos y distingue títulos iguales', () => {
    const a = randomSuffix();
    const b = randomSuffix();
    expect(a).toMatch(/^[a-z0-9]{6}$/);
    expect(buildSlug('Mismo título', a)).not.toBe(buildSlug('Mismo título', 'zzzzzz'));
    expect(a === b && a === randomSuffix()).toBe(false);
  });

  it('con un generador fijo el sufijo es determinista', () => {
    expect(randomSuffix(6, () => 0)).toBe('aaaaaa');
  });
});

const sub = (over: Partial<Submission> = {}): Submission => ({
  id: 's1',
  courseId: 'c1',
  kind: 'initial',
  status: 'pending',
  proposed: null,
  submittedBy: 't1',
  submittedAt: new Date(),
  decidedBy: null,
  decidedAt: null,
  reason: null,
  ...over,
});

describe('submission (data-model.md submissions.status, submissions.kind)', () => {
  it('solo una pendiente se puede decidir', () => {
    expect(() => assertPending(sub())).not.toThrow();
    for (const status of ['approved', 'rejected', 'withdrawn'] as const) {
      expect(() => assertPending(sub({ status }))).toThrowError(
        expect.objectContaining({ code: 'INVALID_STATE' }),
      );
    }
  });

  it('una sola revisión pendiente por curso', () => {
    expect(() => assertNoPending(null)).not.toThrow();
    expect(() => assertNoPending(sub())).toThrowError(
      expect.objectContaining({ code: 'CHANGE_ALREADY_PENDING' }),
    );
  });

  it('el motivo del rechazo es obligatorio y se recorta (FR-019)', () => {
    expect(requireReason('  Falta contenido  ')).toBe('Falta contenido');
    for (const r of ['', '   ', undefined, null]) {
      expect(() => requireReason(r)).toThrowError(
        expect.objectContaining({ code: 'VALIDATION_ERROR' }),
      );
    }
  });
});
