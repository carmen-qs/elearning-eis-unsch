import type { CategoryRecord, CourseRecord, SyllabusSection } from './ports/course-repository.js';
import type {
  ChangeDecisionDto,
  ManagedCourseDto,
  PendingChangeDto,
  ProposedTermsDto,
  SubmissionDto,
} from './ports/course-dtos.js';
import type { CourseTerms } from '../domain/course.js';
import { presentRating } from '../domain/rating.js';
import { isDraftContent, type Submission } from '../domain/submission.js';
import type { CourseDraft, CourseDraftContent } from '../domain/course-draft.js';

export const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

export const termsToDto = (t: CourseTerms): ProposedTermsDto => ({
  modality: t.modality,
  priceCents: t.priceCents,
  accessStart: iso(t.accessStart),
  accessEnd: iso(t.accessEnd),
  minProgressPct: t.minProgressPct,
});

export const termsFromDto = (p: ProposedTermsDto): CourseTerms => ({
  modality: p.modality,
  priceCents: p.priceCents,
  accessStart: p.accessStart ? new Date(p.accessStart) : null,
  accessEnd: p.accessEnd ? new Date(p.accessEnd) : null,
  minProgressPct: p.minProgressPct,
});

/** Spec 017: forma JSON de `CourseDraftContent` (fechas en ISO), en `course_drafts.content` y `submissions.proposed`. */
export interface DraftContentJson {
  title: string;
  description: string;
  categoryId: string;
  terms: ProposedTermsDto;
  sections: CourseDraftContent['sections'];
}

export const draftContentToJson = (c: CourseDraftContent): DraftContentJson => ({
  title: c.title,
  description: c.description,
  categoryId: c.categoryId,
  terms: termsToDto(c.terms),
  sections: c.sections.map((s) => ({ ...s, lessons: s.lessons.map((l) => ({ ...l })) })),
});

export const draftContentFromJson = (j: DraftContentJson): CourseDraftContent => ({
  title: j.title,
  description: j.description,
  categoryId: j.categoryId,
  terms: termsFromDto(j.terms),
  sections: j.sections.map((s) => ({
    id: s.id,
    title: s.title,
    lessons: s.lessons.map((l) => ({
      id: l.id,
      title: l.title,
      durationSeconds: l.durationSeconds,
      videoId: l.videoId ?? null,
    })),
  })),
});

export function submissionToDto(
  s: Submission,
  extra: { courseTitle?: string; teacherName?: string; lessonsWithoutVideo?: number } = {},
): SubmissionDto {
  return {
    id: s.id,
    courseId: s.courseId,
    ...extra,
    kind: s.kind,
    status: s.status,
    // Spec 017: una versión completa se revisa con `GET /director/submissions/{id}/diff`.
    proposed: s.proposed && !isDraftContent(s.proposed) ? termsToDto(s.proposed) : null,
    hasDraftChanges: isDraftContent(s.proposed),
    submittedBy: s.submittedBy,
    submittedAt: s.submittedAt.toISOString(),
    decidedBy: s.decidedBy,
    decidedAt: iso(s.decidedAt),
    reason: s.reason,
  };
}

/**
 * Arma la vista de gestión de un curso (docente y Dirección). Función pura: la usan el adaptador de
 * Prisma y los falsos de las pruebas, así la derivación de `pendingChange` y `lastChangeDecision`
 * (`data-model.md`: sin columna nueva, sale de `submissions`) se prueba sin base de datos.
 */
export function buildManagedCourse(input: {
  course: CourseRecord;
  sections: SyllabusSection[];
  submissions: Submission[];
  includeHistory?: boolean | undefined;
  /** Sin dato (dobles de prueba sin videos): todas las clases cuentan como sin video. */
  lessonsWithoutVideo?: number | undefined;
  /** Spec 017: borrador del curso vivo; con `overlay` (vista del docente) sus datos reemplazan a los publicados. */
  draft?: { draft: CourseDraft; category: CategoryRecord; overlay: boolean } | undefined;
}): ManagedCourseDto {
  const { submissions } = input;
  const d = input.draft;
  const c: CourseRecord = d?.overlay
    ? {
        ...input.course,
        title: d.draft.content.title,
        description: d.draft.content.description,
        category: d.category,
        ...d.draft.content.terms,
        durationSeconds: d.draft.content.sections.reduce(
          (n, s) => n + s.lessons.reduce((m, l) => m + l.durationSeconds, 0),
          0,
        ),
      }
    : input.course;
  const sections: SyllabusSection[] = d?.overlay ? d.draft.content.sections : input.sections;
  const changes = submissions.filter((s) => s.kind === 'change');
  const pending = changes.find((s) => s.status === 'pending') ?? null;
  const decided = changes
    .filter((s) => (s.status === 'approved' || s.status === 'rejected') && s.decidedAt)
    .sort((a, b) => b.decidedAt!.getTime() - a.decidedAt!.getTime())[0];

  const pendingChange: PendingChangeDto | null =
    pending && pending.proposed && !isDraftContent(pending.proposed)
      ? {
          submissionId: pending.id,
          proposed: termsToDto(pending.proposed),
          submittedAt: pending.submittedAt.toISOString(),
        }
      : null;
  const lastChangeDecision: ChangeDecisionDto | null = decided
    ? {
        submissionId: decided.id,
        status: decided.status as 'approved' | 'rejected',
        reason: decided.reason,
        decidedAt: decided.decidedAt!.toISOString(),
      }
    : null;

  return {
    id: c.id,
    slug: c.slug,
    title: c.title,
    status: c.status,
    version: c.version,
    rejectionReason: c.rejectionReason,
    hasPendingChange: pendingChange !== null || d?.draft.status === 'in_review',
    updatedAt: c.updatedAt.toISOString(),
    description: c.description,
    category: { ...c.category },
    teacher: { id: c.teacherId, name: c.teacherName },
    modality: c.modality,
    priceCents: c.priceCents,
    accessWindow:
      c.modality === 'free_limited' && c.accessStart && c.accessEnd
        ? {
            start: c.accessStart.toISOString(),
            end: c.accessEnd.toISOString(),
            minProgressPct: c.minProgressPct ?? 0,
          }
        : null,
    durationSeconds: c.durationSeconds,
    rating: presentRating(c.ratingSum, c.ratingCount),
    sections: sections.map((s, i) => ({
      id: s.id,
      title: s.title,
      position: i + 1,
      lessons: s.lessons.map((l, j) => ({
        id: l.id,
        title: l.title,
        durationSeconds: l.durationSeconds,
        position: j + 1,
      })),
    })),
    lessonsWithoutVideo:
      input.lessonsWithoutVideo ?? sections.reduce((n, s) => n + s.lessons.length, 0),
    pendingChange,
    lastChangeDecision,
    draft: d
      ? {
          status: d.draft.status,
          lastRejectionReason: d.draft.lastRejectionReason,
          updatedAt: d.draft.updatedAt.toISOString(),
        }
      : null,
    ...(input.includeHistory
      ? {
          submissions: [...submissions]
            .sort((a, b) => a.submittedAt.getTime() - b.submittedAt.getTime())
            .map((s) => submissionToDto(s)),
        }
      : {}),
  };
}
