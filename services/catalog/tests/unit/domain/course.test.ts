import { describe, expect, it } from 'vitest';
import {
  assertCanSubmit,
  assertEditable,
  draftTermsIssues,
  missingForSubmission,
  resolveTerms,
  splitPatch,
  termsEqual,
  termsIssues,
  type CourseTerms,
} from '../../../src/domain/course.js';

const paid = (priceCents: number | null = 9900): CourseTerms => ({
  modality: 'paid',
  priceCents,
  accessStart: null,
  accessEnd: null,
  minProgressPct: null,
});
const free = (o: Partial<CourseTerms> = {}): CourseTerms => ({
  modality: 'free_limited',
  priceCents: null,
  accessStart: new Date('2026-12-01T00:00:00Z'),
  accessEnd: new Date('2026-12-31T00:00:00Z'),
  minProgressPct: 80,
  ...o,
});

describe('splitPatch: campos inmediatos y sensibles (FR-013, opción B)', () => {
  it('título, descripción y categoría son inmediatos', () => {
    const r = splitPatch({ title: 'Nuevo', description: 'x', categoryId: 'c1' });
    expect(r.immediate).toEqual({ title: 'Nuevo', description: 'x', categoryId: 'c1' });
    expect(r.sensitive).toEqual({});
  });

  it('precio, modalidad, ventana de acceso y porcentaje son sensibles', () => {
    const when = new Date();
    const r = splitPatch({
      priceCents: 5000,
      modality: 'paid',
      accessStart: when,
      accessEnd: when,
      minProgressPct: 70,
    });
    expect(r.immediate).toEqual({});
    expect(Object.keys(r.sensitive).sort()).toEqual([
      'accessEnd',
      'accessStart',
      'minProgressPct',
      'modality',
      'priceCents',
    ]);
  });

  it('un cambio mixto se reparte', () => {
    const r = splitPatch({ title: 'T', priceCents: 1 });
    expect(r.immediate).toEqual({ title: 'T' });
    expect(r.sensitive).toEqual({ priceCents: 1 });
  });
});

describe('resolveTerms: coherencia con la modalidad (data-model.md courses.modality)', () => {
  it('pasar a gratuito borra el precio y conserva la ventana indicada', () => {
    const t = resolveTerms(paid(), {
      modality: 'free_limited',
      accessStart: new Date('2026-12-01'),
      accessEnd: new Date('2026-12-31'),
      minProgressPct: 60,
    });
    expect(t).toMatchObject({ modality: 'free_limited', priceCents: null, minProgressPct: 60 });
  });

  it('pasar a de pago borra la ventana y el porcentaje', () => {
    const t = resolveTerms(free(), { modality: 'paid', priceCents: 4900 });
    expect(t).toEqual(paid(4900));
  });

  it('cambiar solo el precio de un curso de pago conserva lo demás', () => {
    expect(resolveTerms(paid(), { priceCents: 100 })).toEqual(paid(100));
  });

  it('un precio en un curso gratuito se ignora', () => {
    expect(resolveTerms(free(), { priceCents: 100 }).priceCents).toBeNull();
  });
});

describe('termsEqual', () => {
  it('compara también las fechas por valor', () => {
    expect(termsEqual(free(), free())).toBe(true);
    expect(termsEqual(free(), free({ minProgressPct: 70 }))).toBe(false);
    expect(termsEqual(free(), free({ accessEnd: new Date('2027-01-01T00:00:00Z') }))).toBe(false);
    expect(termsEqual(paid(1), paid(2))).toBe(false);
  });
});

describe('termsIssues: validez completa (FR-011)', () => {
  it('un curso de pago exige precio mayor que cero', () => {
    expect(termsIssues(paid(9900))).toEqual([]);
    for (const p of [null, 0, -5]) {
      expect(termsIssues(paid(p))).toEqual([expect.objectContaining({ campo: 'priceCents' })]);
    }
  });

  it('un curso gratuito exige ventana con inicio anterior al fin y porcentaje entre 1 y 100', () => {
    expect(termsIssues(free())).toEqual([]);
    expect(termsIssues(free({ accessStart: null })).map((i) => i.campo)).toContain('accessStart');
    expect(termsIssues(free({ accessEnd: null })).map((i) => i.campo)).toContain('accessEnd');
    expect(
      termsIssues(free({ accessEnd: new Date('2026-11-01T00:00:00Z') }))
        .map((i) => i.motivo)
        .join(),
    ).toMatch(/anterior/);
    for (const pct of [null, 0, 101]) {
      expect(termsIssues(free({ minProgressPct: pct })).map((i) => i.campo)).toContain(
        'minProgressPct',
      );
    }
    expect(termsIssues(free({ minProgressPct: 1 }))).toEqual([]);
    expect(termsIssues(free({ minProgressPct: 100 }))).toEqual([]);
  });

  it('los mensajes están en español', () => {
    const all = [
      ...termsIssues(paid(null)),
      ...termsIssues(free({ accessStart: null, accessEnd: null, minProgressPct: null })),
    ];
    for (const i of all) expect(i.motivo).toMatch(/[a-záéíóú]/i);
    expect(all.length).toBeGreaterThanOrEqual(4);
  });
});

describe('draftTermsIssues: un borrador puede estar incompleto', () => {
  it('no exige precio ni ventana, solo coherencia de lo informado', () => {
    expect(draftTermsIssues(paid(null))).toEqual([]);
    expect(
      draftTermsIssues(free({ accessStart: null, accessEnd: null, minProgressPct: null })),
    ).toEqual([]);
  });

  it('pero rechaza una ventana invertida, un precio no positivo o un porcentaje fuera de rango', () => {
    expect(draftTermsIssues(free({ accessEnd: new Date('2020-01-01') }))).toHaveLength(1);
    expect(draftTermsIssues(paid(0))).toHaveLength(1);
    expect(draftTermsIssues(free({ minProgressPct: 150 }))).toHaveLength(1);
  });
});

describe('missingForSubmission (FR-014)', () => {
  const complete = { description: 'SQL desde cero', terms: paid(), sections: [{ lessons: [{}] }] };

  it('un curso completo no tiene faltantes', () => {
    expect(missingForSubmission(complete)).toEqual([]);
  });

  it('indica en español exactamente qué falta', () => {
    const m = missingForSubmission({ description: '   ', terms: paid(null), sections: [] });
    expect(m.map((i) => i.campo).sort()).toEqual(['description', 'priceCents', 'sections']);
    expect(m.find((i) => i.campo === 'description')!.motivo).toMatch(/descripci[oó]n/i);
  });

  it('se necesita al menos una sección con al menos una clase', () => {
    expect(
      missingForSubmission({ ...complete, sections: [{ lessons: [] }] }).map((i) => i.campo),
    ).toEqual(['sections']);
    expect(
      missingForSubmission({ ...complete, sections: [{ lessons: [] }, { lessons: [{}] }] }),
    ).toEqual([]);
  });

  it('un curso gratuito sin ventana lista los campos de la ventana', () => {
    const m = missingForSubmission({
      ...complete,
      terms: free({ accessStart: null, accessEnd: null, minProgressPct: null }),
    });
    expect(m.map((i) => i.campo).sort()).toEqual(['accessEnd', 'accessStart', 'minProgressPct']);
  });
});

describe('estados', () => {
  it('un curso en revisión no se edita (FR-015)', () => {
    expect(() => assertEditable('in_review')).toThrowError(
      expect.objectContaining({ code: 'COURSE_LOCKED' }),
    );
    for (const s of ['draft', 'rejected', 'published'] as const)
      expect(() => assertEditable(s)).not.toThrow();
  });

  it('solo un borrador o un rechazado se envía a revisión', () => {
    for (const s of ['draft', 'rejected'] as const) expect(() => assertCanSubmit(s)).not.toThrow();
    for (const s of ['in_review', 'published'] as const) {
      expect(() => assertCanSubmit(s)).toThrowError(
        expect.objectContaining({ code: 'INVALID_STATE' }),
      );
    }
  });
});
