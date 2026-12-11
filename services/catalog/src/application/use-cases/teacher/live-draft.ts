import { isLive } from '../../../domain/course.js';
import {
  assertDraftEditable,
  draftFromLive,
  type CourseDraft,
  type CourseDraftContent,
} from '../../../domain/course-draft.js';
import { DomainError } from '../../../domain/errors.js';
import type {
  CourseRecord,
  SyllabusSection,
  Tx,
  UnitOfWork,
} from '../../ports/course-repository.js';
import type { Clock } from '../../ports/clock.js';
import { draftLessonIds } from '../../../domain/course-draft.js';

/** Spec 017 (US7): lo publicado de un curso, en la forma de un borrador. */
export function liveContent(course: CourseRecord, sections: SyllabusSection[]): CourseDraftContent {
  return {
    title: course.title,
    description: course.description,
    categoryId: course.category.id,
    terms: {
      modality: course.modality,
      priceCents: course.priceCents,
      accessStart: course.accessStart,
      accessEnd: course.accessEnd,
      minProgressPct: course.minProgressPct,
    },
    sections: sections.map((s) => ({
      id: s.id,
      title: s.title,
      lessons: s.lessons.map((l) => ({
        id: l.id,
        title: l.title,
        durationSeconds: l.durationSeconds,
        videoId: l.videoId ?? null,
      })),
    })),
  };
}

/** Un curso vivo (`published` o `coming_soon`) se edita siempre a través de su borrador (FR-034). */
export const editsGoToDraft = (course: CourseRecord): boolean => isLive(course.status);

/**
 * Bloquea el borrador del curso vivo o lo crea como copia de lo publicado. Un borrador en revisión no se edita, y
 * tampoco un curso con un cambio de condiciones anterior a la spec 017 aún pendiente.
 */
export async function openDraft(
  tx: Tx,
  course: CourseRecord,
  actorId: string,
  now: Date,
): Promise<CourseDraft> {
  const existing = await tx.drafts.lock(course.id);
  if (existing) {
    assertDraftEditable(existing);
    return existing;
  }
  if (await tx.submissions.findPending(course.id)) {
    throw new DomainError(
      'CHANGE_ALREADY_PENDING',
      'Ya hay un cambio en revisión para este curso: retíralo antes de proponer otro',
    );
  }
  return {
    courseId: course.id,
    content: draftFromLive(liveContent(course, await tx.courses.syllabusOf(course.id))),
    status: 'editing',
    baseVersion: course.version,
    lastRejectionReason: null,
    createdBy: actorId,
    updatedAt: now,
  };
}

/**
 * Spec 017 (R-08, `DraftVideoGate`): antes de subir o quitar el video de una clase de un curso vivo, el borrador
 * debe existir (se crea desde lo publicado), estar en edición y contener la clase.
 */
export async function prepareDraftLesson(
  uow: UnitOfWork,
  clock: Clock,
  i: { courseId: string; lessonId: string; actorId: string },
): Promise<void> {
  await uow.run(async (tx) => {
    const course = await tx.courses.lock(i.courseId);
    if (!course) throw new DomainError('NOT_FOUND', 'El curso no existe');
    const now = clock.now();
    const draft = await openDraft(tx, course, i.actorId, now);
    if (!draftLessonIds(draft.content).includes(i.lessonId)) {
      throw new DomainError('NOT_FOUND', 'La clase no existe');
    }
    if (!(await tx.drafts.lock(course.id))) await tx.drafts.save(draft);
  });
}
