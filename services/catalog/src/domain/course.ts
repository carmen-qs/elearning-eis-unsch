import { DomainError } from './errors.js';

/** `data-model.md` `courses.status` */
export type CourseStatus = 'draft' | 'in_review' | 'published' | 'rejected' | 'coming_soon';
/** Spec 017: estados vivos (visibles en el catálogo). Sus cambios van a una versión en borrador (FR-034). */
export const LIVE_STATUSES: readonly CourseStatus[] = ['published', 'coming_soon'];
export const isLive = (s: CourseStatus): boolean => LIVE_STATUSES.includes(s);
/** `data-model.md` `courses.modality` */
export type CourseModality = 'paid' | 'free_limited';

/**
 * Condiciones comerciales del curso: precio, modalidad, ventana de acceso y porcentaje para
 * certificar. Son los campos **sensibles** (FR-013): en un curso publicado solo cambian si la
 * Dirección autoriza el cambio.
 */
export interface CourseTerms {
  modality: CourseModality;
  /** Céntimos de PEN (`courses.price_cents`); `null` en cursos gratuitos. */
  priceCents: number | null;
  accessStart: Date | null;
  accessEnd: Date | null;
  /** 1–100 (`courses.min_progress_pct`); solo cursos gratuitos. */
  minProgressPct: number | null;
}

export interface Issue {
  campo: string;
  motivo: string;
}

export const SENSITIVE_FIELDS = [
  'modality',
  'priceCents',
  'accessStart',
  'accessEnd',
  'minProgressPct',
] as const;
export const IMMEDIATE_FIELDS = ['title', 'description', 'categoryId'] as const;

export interface ImmediateFields {
  title?: string;
  description?: string;
  categoryId?: string;
}

/** Separa un cambio en lo que se publica de inmediato y lo que necesita autorización (FR-013). */
export function splitPatch(patch: ImmediateFields & Partial<CourseTerms>): {
  immediate: ImmediateFields;
  sensitive: Partial<CourseTerms>;
} {
  const immediate: ImmediateFields = {};
  const sensitive: Record<string, unknown> = {};
  for (const k of IMMEDIATE_FIELDS) if (patch[k] !== undefined) immediate[k] = patch[k] as never;
  for (const k of SENSITIVE_FIELDS) if (patch[k] !== undefined) sensitive[k] = patch[k];
  return { immediate, sensitive: sensitive as Partial<CourseTerms> };
}

/** Aplica un cambio sobre las condiciones actuales y deja solo lo coherente con la modalidad. */
export function resolveTerms(current: CourseTerms, patch: Partial<CourseTerms>): CourseTerms {
  const merged = { ...current, ...patch };
  if (merged.modality === 'paid') {
    return {
      modality: 'paid',
      priceCents: merged.priceCents,
      accessStart: null,
      accessEnd: null,
      minProgressPct: null,
    };
  }
  return {
    modality: 'free_limited',
    priceCents: null,
    accessStart: merged.accessStart,
    accessEnd: merged.accessEnd,
    minProgressPct: merged.minProgressPct,
  };
}

const sameDate = (a: Date | null, b: Date | null) =>
  (a?.getTime() ?? null) === (b?.getTime() ?? null);

export function termsEqual(a: CourseTerms, b: CourseTerms): boolean {
  return (
    a.modality === b.modality &&
    a.priceCents === b.priceCents &&
    a.minProgressPct === b.minProgressPct &&
    sameDate(a.accessStart, b.accessStart) &&
    sameDate(a.accessEnd, b.accessEnd)
  );
}

/** Validez **completa** (FR-011): lo exigido para enviar a revisión y para aplicar un cambio sensible. */
export function termsIssues(t: CourseTerms): Issue[] {
  const issues: Issue[] = [];
  if (t.modality === 'paid') {
    if (t.priceCents === null || t.priceCents <= 0) {
      issues.push({
        campo: 'priceCents',
        motivo: 'El precio de un curso de pago debe ser mayor que cero',
      });
    }
    return issues;
  }
  if (!t.accessStart)
    issues.push({
      campo: 'accessStart',
      motivo: 'Indica la fecha de inicio de la ventana de acceso',
    });
  if (!t.accessEnd)
    issues.push({ campo: 'accessEnd', motivo: 'Indica la fecha de fin de la ventana de acceso' });
  if (t.accessStart && t.accessEnd && t.accessStart >= t.accessEnd) {
    issues.push({ campo: 'accessEnd', motivo: 'La fecha de inicio debe ser anterior a la de fin' });
  }
  if (t.minProgressPct === null || t.minProgressPct < 1 || t.minProgressPct > 100) {
    issues.push({
      campo: 'minProgressPct',
      motivo: 'El porcentaje mínimo para certificar debe estar entre 1 % y 100 %',
    });
  }
  return issues;
}

/** Validez **parcial** de un borrador: solo la coherencia de lo que ya está informado (FR-014 valida el resto al enviar). */
export function draftTermsIssues(t: CourseTerms): Issue[] {
  const issues: Issue[] = [];
  if (t.priceCents !== null && t.priceCents <= 0) {
    issues.push({
      campo: 'priceCents',
      motivo: 'El precio de un curso de pago debe ser mayor que cero',
    });
  }
  if (t.accessStart && t.accessEnd && t.accessStart >= t.accessEnd) {
    issues.push({ campo: 'accessEnd', motivo: 'La fecha de inicio debe ser anterior a la de fin' });
  }
  if (t.minProgressPct !== null && (t.minProgressPct < 1 || t.minProgressPct > 100)) {
    issues.push({
      campo: 'minProgressPct',
      motivo: 'El porcentaje mínimo para certificar debe estar entre 1 % y 100 %',
    });
  }
  return issues;
}

/** FR-014: lo que falta para poder enviar a revisión, en español. */
export function missingForSubmission(input: {
  description: string;
  terms: CourseTerms;
  sections: ReadonlyArray<{ lessons: ReadonlyArray<unknown> }>;
}): Issue[] {
  const missing: Issue[] = [];
  if (input.description.trim() === '') {
    missing.push({ campo: 'description', motivo: 'Falta la descripción del curso' });
  }
  if (!input.sections.some((s) => s.lessons.length > 0)) {
    missing.push({
      campo: 'sections',
      motivo: 'Agrega al menos una sección con al menos una clase',
    });
  }
  missing.push(...termsIssues(input.terms));
  return missing;
}

/** FR-015: un curso en revisión no se modifica. */
export function assertEditable(status: CourseStatus): void {
  if (status === 'in_review') {
    throw new DomainError(
      'COURSE_LOCKED',
      'El curso está en revisión: retíralo de la revisión para editarlo',
    );
  }
}

/** Solo un borrador o un curso rechazado se envía a revisión. */
export function assertCanSubmit(status: CourseStatus): void {
  if (status === 'draft' || status === 'rejected') return;
  throw new DomainError(
    'INVALID_STATE',
    status === 'in_review' ? 'El curso ya está en revisión' : 'El curso ya está publicado',
  );
}
