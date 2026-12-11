import { assertEditable } from '../../../domain/course.js';
import { DomainError } from '../../../domain/errors.js';
import type { ManagedCourseDto } from '../../ports/course-dtos.js';
import type { SyllabusSection } from '../../ports/course-repository.js';
import {
  assertVersion,
  lockOwned,
  validationError,
  type Actor,
  type RequestContext,
  type TeacherDeps,
} from './deps.js';
import { editDraftSyllabus } from '../../../domain/course-draft.js';
import { editsGoToDraft, openDraft } from './live-draft.js';

export interface SyllabusInput {
  id?: string;
  title: string;
  lessons: Array<{ id?: string; title: string; durationSeconds: number }>;
}

export interface ReplaceSyllabusInput extends RequestContext {
  actor: Actor;
  courseId: string;
  version: number;
  sections: SyllabusInput[];
}

/**
 * FR-010 / research R-12: reemplaza el temario completo en una sola transacción (agregar, editar,
 * reordenar y eliminar). Conserva los ids informados, recalcula la duración y la cantidad de clases.
 * En un curso publicado con inscritos no se pueden eliminar clases.
 */
export async function replaceSyllabus(
  deps: TeacherDeps,
  input: ReplaceSyllabusInput,
): Promise<ManagedCourseDto> {
  const queued = await deps.uow.run(async (tx) => {
    const course = await lockOwned(tx, input.courseId, input.actor.id);
    assertEditable(course.status);
    assertVersion(course, input.version);

    if (editsGoToDraft(course)) {
      // Spec 017 (FR-034): el temario de un curso vivo cambia solo en su borrador.
      const now = deps.clock.now();
      const draft = await openDraft(tx, course, input.actor.id, now);
      const content = editDraftSyllabus(draft.content, input.sections, deps.newId);
      const liveLessons = (await tx.courses.syllabusOf(course.id)).flatMap((s) =>
        s.lessons.map((l) => l.id),
      );
      const kept = new Set(content.sections.flatMap((s) => s.lessons.map((l) => l.id)));
      if (
        liveLessons.some((id) => !kept.has(id)) &&
        (await deps.enrollments.hasEnrollments(course.id))
      ) {
        throw new DomainError(
          'SYLLABUS_HAS_ENROLLMENTS',
          'Este curso ya tiene estudiantes inscritos: no se pueden eliminar clases, solo agregar, renombrar o reordenar.',
        );
      }
      await tx.drafts.save({ ...draft, content, updatedAt: now });
      await tx.audit.record({
        courseId: course.id,
        actorId: input.actor.id,
        action: 'course.draft_syllabus_updated',
        after: {
          sections: content.sections.length,
          lessons: content.sections.reduce((n, s) => n + s.lessons.length, 0),
        },
        requestId: input.requestId,
      });
      return false;
    }

    const current = await tx.courses.syllabusOf(course.id);
    const knownSections = new Set(current.map((s) => s.id));
    const knownLessons = new Set(current.flatMap((s) => s.lessons.map((l) => l.id)));

    const issues: Array<{ campo: string; motivo: string }> = [];
    const seen = new Set<string>();
    const next: SyllabusSection[] = input.sections.map((s, i) => {
      if (s.id !== undefined && (!knownSections.has(s.id) || seen.has(s.id))) {
        issues.push({
          campo: `sections.${i}.id`,
          motivo: 'La sección no pertenece a este curso o está repetida',
        });
      }
      const id = s.id ?? deps.newId();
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
          const lid = l.id ?? deps.newId();
          seen.add(lid);
          return { id: lid, title: l.title, durationSeconds: l.durationSeconds };
        }),
      };
    });
    if (issues.length > 0) throw validationError(issues);

    // Caso límite: en un curso publicado con inscritos no se elimina contenido ya cursado.
    if (course.status === 'published') {
      const kept = new Set(next.flatMap((s) => s.lessons.map((l) => l.id)));
      const removed = [...knownLessons].filter((id) => !kept.has(id));
      if (removed.length > 0 && (await deps.enrollments.hasEnrollments(course.id))) {
        throw new DomainError(
          'SYLLABUS_HAS_ENROLLMENTS',
          'Este curso ya tiene estudiantes inscritos: no se pueden eliminar clases, solo agregar, renombrar o reordenar.',
        );
      }
    }

    const lessons = next.flatMap((s) => s.lessons);
    const durationSeconds = lessons.reduce((a, l) => a + l.durationSeconds, 0);
    const now = deps.clock.now();
    await tx.courses.replaceSyllabus(course.id, next);
    const ok = await tx.courses.update(
      course.id,
      input.version,
      { durationSeconds, lessonCount: lessons.length, teacherName: input.actor.name },
      now,
    );
    if (!ok)
      throw new DomainError(
        'EDIT_CONFLICT',
        'El curso cambió desde que lo abriste. Recarga la página para ver la versión vigente.',
      );
    await tx.audit.record({
      courseId: course.id,
      actorId: input.actor.id,
      action: 'course.syllabus_updated',
      before: {
        sections: current.length,
        lessons: knownLessons.size,
        durationSeconds: course.durationSeconds,
      },
      after: { sections: next.length, lessons: lessons.length, durationSeconds },
      requestId: input.requestId,
    });

    // El temario de un curso publicado se ve de inmediato en el catálogo.
    if (course.status === 'published') {
      await tx.outbox.add([
        {
          kind: 'cache',
          payload: {
            list: true,
            slugs: [course.slug],
            categorySlug: course.category.slug,
            requestId: input.requestId,
          },
        },
      ]);
      return true;
    }
    return false;
  });

  if (queued) deps.kick();
  return (await deps.reader.getManaged(input.courseId))!;
}
