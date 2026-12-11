import { describe, expect, it } from 'vitest';
import {
  REAPPLY_AFTER_DAYS,
  canApplyAt,
  validateApplication,
} from '../../../src/domain/teacher-application.js';

// Spec 017 (US1, data-model.md §1.1 `TeacherApplication`).

const valid = {
  specialty: 'Bases de datos',
  bio: 'Ingeniero de sistemas con 8 años enseñando bases de datos en la UNSCH y en institutos.',
  profileUrl: 'https://www.linkedin.com/in/luis-huaman',
  proposedTitle: 'SQL desde cero',
  proposedSummary: 'Consultas, índices y diseño de tablas con ejemplos reales.',
};
const issuesOf = (over: Partial<typeof valid>) => {
  const r = validateApplication({ ...valid, ...over });
  return r.ok ? [] : r.issues.map((i) => i.campo);
};

describe('TeacherApplication', () => {
  it('acepta una solicitud válida y recorta los espacios', () => {
    expect(validateApplication({ ...valid, specialty: '  Bases de datos  ' })).toEqual({
      ok: true,
      value: valid,
    });
  });

  it('límites de especialidad (3–120), presentación (50–2 000), título (5–120) y resumen (20–1 000)', () => {
    expect(issuesOf({ specialty: 'ab' })).toEqual(['specialty']);
    expect(issuesOf({ specialty: 'x'.repeat(121) })).toEqual(['specialty']);
    expect(issuesOf({ bio: 'x'.repeat(49) })).toEqual(['bio']);
    expect(issuesOf({ bio: 'x'.repeat(2001) })).toEqual(['bio']);
    expect(issuesOf({ proposedTitle: 'abcd' })).toEqual(['proposedTitle']);
    expect(issuesOf({ proposedTitle: 'x'.repeat(121) })).toEqual(['proposedTitle']);
    expect(issuesOf({ proposedSummary: 'x'.repeat(19) })).toEqual(['proposedSummary']);
    expect(issuesOf({ proposedSummary: 'x'.repeat(1001) })).toEqual(['proposedSummary']);
    expect(issuesOf({ bio: 'x'.repeat(50), proposedSummary: 'x'.repeat(20) })).toEqual([]);
  });

  it('el enlace de perfil: solo https, máx. 300; rechaza javascript: y http:', () => {
    expect(issuesOf({ profileUrl: 'http://example.org/cv' })).toEqual(['profileUrl']);
    expect(issuesOf({ profileUrl: 'javascript:alert(1)' })).toEqual(['profileUrl']);
    expect(issuesOf({ profileUrl: 'no es una url' })).toEqual(['profileUrl']);
    expect(issuesOf({ profileUrl: `https://example.org/${'x'.repeat(281)}` })).toEqual([
      'profileUrl',
    ]);
    expect(issuesOf({ profileUrl: 'https://github.com/luis' })).toEqual([]);
  });

  it('tras un rechazo se puede volver a postular a los 30 días', () => {
    expect(REAPPLY_AFTER_DAYS).toBe(30);
    const decided = new Date('2026-12-01T10:00:00Z');
    expect(canApplyAt(decided).toISOString()).toBe('2026-12-31T10:00:00.000Z');
  });
});
