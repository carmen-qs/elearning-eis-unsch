import {
  draftTermsIssues,
  missingForSubmission,
  resolveTerms,
  type CourseTerms,
  type ImmediateFields,
  type Issue,
} from './course.js';
import { DomainError } from './errors.js';

/**
 * Spec 017 (US7, data-model.md §2.2 `CourseDraft.content`): copia editable de un curso publicado o «Próximamente».
 * Ningún cambio de un docente a un curso vivo se ve hasta que la Dirección aprueba esta versión (FR-034).
 */
export interface DraftLesson {
  id: string;
  title: string;
  durationSeconds: number;
  /** Video de la clase en esta versión (`lessons.stream_video_uid` al aprobar); `null` sin video. */
  videoId: string | null;
}

export interface DraftSection {
  id: string;
  title: string;
  lessons: DraftLesson[];
}

export interface CourseDraftContent {
  title: string;
  description: string;
  categoryId: string;
  terms: CourseTerms;
  sections: DraftSection[];
}

/** `data-model.md` `CourseDraft.status`. */
export type CourseDraftStatus = 'editing' | 'in_review';

export interface CourseDraft {
  courseId: string;
  content: CourseDraftContent;
  status: CourseDraftStatus;
  /** `courses.version` cuando se creó el borrador. */
  baseVersion: number;
  lastRejectionReason: string | null;
  createdBy: string;
  updatedAt: Date;
}

export interface SyllabusEdit {
  id?: string;
  title: string;
  lessons: Array<{ id?: string; title: string; durationSeconds: number }>;
}

const clone = (c: CourseDraftContent): CourseDraftContent => ({
  ...c,
  terms: { ...c.terms },
  sections: c.sections.map((s) => ({ ...s, lessons: s.lessons.map((l) => ({ ...l })) })),
});

const invalid = (issues: Issue[]) =>
  new DomainError('VALIDATION_ERROR', 'Los datos enviados no son válidos', issues);

/** El borrador nace como copia exacta de lo publicado. */
export function draftFromLive(live: CourseDraftContent): CourseDraftContent {
  return clone(live);
}

/** Mientras la versión está en revisión, el docente no la modifica (debe retirarla). */
export function assertDraftEditable(d: Pick<CourseDraft, 'status'>): void {
  if (d.status === 'in_review') {
    throw new DomainError(
      'COURSE_LOCKED',
      'Tus cambios están en revisión: retíralos de la revisión para seguir editando',
    );
  }
}

/** Datos y condiciones: en el borrador todo se aplica junto y se valida como en un curso en borrador. */
export function editDraftFields(
  content: CourseDraftContent,
  patch: ImmediateFields & Partial<CourseTerms>,
): CourseDraftContent {
  const next = clone(content);
  if (patch.title !== undefined) next.title = patch.title;
  if (patch.description !== undefined) next.description = patch.description;
  if (patch.categoryId !== undefined) next.categoryId = patch.categoryId;
  const sensitive: Partial<CourseTerms> = {};
  for (const k of [
    'modality',
    'priceCents',
    'accessStart',
    'accessEnd',
    'minProgressPct',
  ] as const) {
    if (patch[k] !== undefined) (sensitive as Record<string, unknown>)[k] = patch[k];
  }
  if (Object.keys(sensitive).length > 0) {
    next.terms = resolveTerms(next.terms, sensitive);
    const issues = draftTermsIssues(next.terms);
    if (issues.length > 0) throw invalid(issues);
  }
  return next;
}

/**
 * Reemplaza el temario del borrador (agregar, editar, reordenar y quitar). Conserva los ids informados y el video de
 * cada clase existente; las nuevas reciben un id estable que se mantiene al aprobar.
 */
export function editDraftSyllabus(
  content: CourseDraftContent,
  sections: SyllabusEdit[],
  newId: () => string,
): CourseDraftContent {
  const knownSections = new Set(content.sections.map((s) => s.id));
  const knownLessons = new Map(
    content.sections.flatMap((s) => s.lessons.map((l) => [l.id, l] as const)),
  );
  const issues: Issue[] = [];
  const seen = new Set<string>();
  const next = sections.map((s, i): DraftSection => {
    if (s.id !== undefined && (!knownSections.has(s.id) || seen.has(s.id))) {
      issues.push({
        campo: `sections.${i}.id`,
        motivo: 'La sección no pertenece a este curso o está repetida',
      });
    }
    const id = s.id ?? newId();
    seen.add(id);
    return {
      id,
      title: s.title,
      lessons: s.lessons.map((l, j) => {
        if (l.id !== undefined && (!knownLessons.has(l.id) || seen.has(l.id))) {
          issues.push({
            campo: `sections.${i}.lessons.${j}.id`,
            motivo: 'La clase no pertenece a este curso o está repetida',
          });
        }
        const lid = l.id ?? newId();
        seen.add(lid);
        return {
          id: lid,
          title: l.title,
          durationSeconds: l.durationSeconds,
          videoId: (l.id !== undefined ? knownLessons.get(l.id)?.videoId : null) ?? null,
        };
      }),
    };
  });
  if (issues.length > 0) throw invalid(issues);
  return { ...clone(content), sections: next };
}

/** Video nuevo (o quitado) de una clase del borrador; `null` si la clase no está en el borrador. */
export function setDraftLessonVideo(
  content: CourseDraftContent,
  lessonId: string,
  videoId: string | null,
  durationSeconds?: number,
): { content: CourseDraftContent; previousVideoId: string | null } | null {
  const next = clone(content);
  for (const s of next.sections) {
    const l = s.lessons.find((x) => x.id === lessonId);
    if (!l) continue;
    const previousVideoId = l.videoId;
    l.videoId = videoId;
    if (durationSeconds !== undefined) l.durationSeconds = Math.max(1, Math.round(durationSeconds));
    return { content: next, previousVideoId };
  }
  return null;
}

export const draftLessonIds = (c: CourseDraftContent): string[] =>
  c.sections.flatMap((s) => s.lessons.map((l) => l.id));

export const draftVideoIds = (c: CourseDraftContent): Set<string> =>
  new Set(c.sections.flatMap((s) => s.lessons.flatMap((l) => (l.videoId ? [l.videoId] : []))));

/** Lo que falta para enviar la versión a revisión (mismas reglas que un curso nuevo). */
export function draftIssues(c: CourseDraftContent): Issue[] {
  return missingForSubmission({ description: c.description, terms: c.terms, sections: c.sections });
}
