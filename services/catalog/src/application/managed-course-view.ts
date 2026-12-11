import type { CourseRecord, SyllabusSection } from './ports/course-repository.js';
import type {
  ChangeDecisionDto,
  ManagedCourseDto,
  PendingChangeDto,
  ProposedTermsDto,
  SubmissionDto,
} from './ports/course-dtos.js';
import type { CourseTerms } from '../domain/course.js';
import { presentRating } from '../domain/rating.js';
import type { Submission } from '../domain/submission.js';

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
    proposed: s.proposed ? termsToDto(s.proposed) : null,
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
}): ManagedCourseDto {
  const { course: c, sections, submissions } = input;
  const changes = submissions.filter((s) => s.kind === 'change');
  const pending = changes.find((s) => s.status === 'pending') ?? null;
  const decided = changes
    .filter((s) => (s.status === 'approved' || s.status === 'rejected') && s.decidedAt)
    .sort((a, b) => b.decidedAt!.getTime() - a.decidedAt!.getTime())[0];

  const pendingChange: PendingChangeDto | null =
    pending && pending.proposed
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
    hasPendingChange: pendingChange !== null,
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
    ...(input.includeHistory
      ? {
          submissions: [...submissions]
            .sort((a, b) => a.submittedAt.getTime() - b.submittedAt.getTime())
            .map((s) => submissionToDto(s)),
        }
      : {}),
  };
}
