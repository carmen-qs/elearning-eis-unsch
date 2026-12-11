import { isLive } from '../../../domain/course.js';
import { DomainError } from '../../../domain/errors.js';
import type { ManagedCourseDto } from '../../ports/course-dtos.js';
import { lockOwned, type Actor, type RequestContext, type TeacherDeps } from './deps.js';

export interface WithdrawInput extends RequestContext {
  actor: Actor;
  courseId: string;
}

/**
 * FR-015, FR-013: un curso en revisión vuelve a borrador; en un curso publicado se descarta el
 * cambio pendiente (el curso conserva sus valores vigentes).
 */
export async function withdrawSubmission(
  deps: TeacherDeps,
  input: WithdrawInput,
): Promise<ManagedCourseDto> {
  await deps.uow.run(async (tx) => {
    const course = await lockOwned(tx, input.courseId, input.actor.id);
    const now = deps.clock.now();
    const pending = await tx.submissions.findPending(course.id);

    if (course.status === 'in_review') {
      if (pending) {
        await tx.submissions.decide(pending.id, {
          status: 'withdrawn',
          decidedBy: input.actor.id,
          decidedAt: now,
        });
      }
      const ok = await tx.courses.update(course.id, course.version, { status: 'draft' }, now);
      if (!ok)
        throw new DomainError(
          'EDIT_CONFLICT',
          'El curso cambió mientras lo retirabas. Inténtalo de nuevo.',
        );
      await tx.audit.record({
        courseId: course.id,
        actorId: input.actor.id,
        action: 'course.withdrawn',
        before: { status: 'in_review' },
        after: { status: 'draft' },
        requestId: input.requestId,
      });
      return;
    }

    if (isLive(course.status) && pending?.kind === 'change') {
      // Spec 017: el borrador vuelve a edición (o, en un cambio anterior a la spec, solo se descarta el envío).
      const draft = await tx.drafts.lock(course.id);
      if (draft) await tx.drafts.save({ ...draft, status: 'editing', updatedAt: now });
      await tx.submissions.decide(pending.id, {
        status: 'withdrawn',
        decidedBy: input.actor.id,
        decidedAt: now,
      });
      await tx.audit.record({
        courseId: course.id,
        actorId: input.actor.id,
        action: 'course.change_withdrawn',
        before: draft ? { draft: true } : { proposed: pending.proposed },
        requestId: input.requestId,
      });
      return;
    }

    throw new DomainError(
      'INVALID_STATE',
      'No hay nada que retirar: el curso no está en revisión ni tiene un cambio pendiente',
    );
  });
  return (await deps.reader.getManaged(input.courseId))!;
}
