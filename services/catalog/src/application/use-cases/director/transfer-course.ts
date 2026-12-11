import { DomainError } from '../../../domain/errors.js';
import type { ManagedCourseDto } from '../../ports/course-dtos.js';
import type { DirectorDeps } from './deps.js';

export interface TransferInput {
  directorId: string;
  courseId: string;
  teacherId: string;
  requestId: string;
}

/**
 * Spec 017 (US3, R-06): pasa un curso a otro docente. Todo lo que cuelga del curso (temario, videos, subtítulos,
 * borrador, revisiones, inscripciones, ventas y certificados) se queda: solo cambian el dueño y el nombre visible.
 * El destino se valida en auth antes de abrir la transacción.
 */
export async function transferCourse(
  deps: DirectorDeps,
  input: TransferInput,
): Promise<ManagedCourseDto> {
  const current = await deps.reader.getManaged(input.courseId, { overlayDraft: false });
  if (!current) throw new DomainError('NOT_FOUND', 'El curso no existe');
  if (current.teacher.id === input.teacherId) {
    throw new DomainError('SAME_TEACHER', 'El curso ya pertenece a ese docente');
  }
  const target = await deps.teachers.profile(input.teacherId);
  if (!target || target.role !== 'teacher') {
    throw new DomainError('TARGET_NOT_TEACHER', 'La cuenta de destino no es docente');
  }

  await deps.uow.run(async (tx) => {
    const course = await tx.courses.lock(input.courseId);
    if (!course) throw new DomainError('NOT_FOUND', 'El curso no existe');
    if (course.teacherId === target.id) {
      throw new DomainError('SAME_TEACHER', 'El curso ya pertenece a ese docente');
    }
    const now = deps.clock.now();
    const ok = await tx.courses.update(
      course.id,
      course.version,
      { teacherId: target.id, teacherName: target.name },
      now,
    );
    if (!ok) {
      throw new DomainError(
        'EDIT_CONFLICT',
        'El curso cambió mientras se transfería. Inténtalo de nuevo.',
      );
    }
    await tx.audit.record({
      courseId: course.id,
      actorId: input.directorId,
      action: 'course.transferred',
      before: { teacherId: course.teacherId, teacherName: course.teacherName },
      after: { teacherId: target.id, teacherName: target.name },
      requestId: input.requestId,
    });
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
      {
        kind: 'event',
        payload: {
          type: 'course.transferred',
          occurredAt: now.toISOString(),
          requestId: input.requestId,
          payload: {
            courseId: course.id,
            fromTeacherId: course.teacherId,
            toTeacherId: target.id,
            teacherName: target.name,
          },
        },
      },
    ]);
  });
  deps.kick();

  const out = await deps.reader.getManaged(input.courseId, {
    includeHistory: true,
    overlayDraft: false,
  });
  if (!out) throw new DomainError('NOT_FOUND', 'El curso no existe');
  return out;
}
