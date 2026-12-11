import { DomainError } from '../../../domain/errors.js';
import { assertPending, requireReason } from '../../../domain/submission.js';
import { submissionToDto } from '../../managed-course-view.js';
import type { SubmissionDto } from '../../ports/course-dtos.js';
import { lockForDecision, type DecisionInput, type DirectorDeps } from './deps.js';

export interface RejectInput extends DecisionInput {
  reason: string | undefined;
}

/**
 * FR-019: rechaza un envío con un motivo obligatorio. Un primer envío pasa a "rechazado" y el docente
 * ve el motivo; un cambio sensible rechazado deja el curso publicado con sus valores anteriores. Un
 * rechazo no toca lo público, así que no invalida la caché.
 */
export async function rejectSubmission(
  deps: DirectorDeps,
  input: RejectInput,
): Promise<SubmissionDto> {
  const reason = requireReason(input.reason);
  const result = await deps.uow.run(async (tx) => {
    const { submission, course } = await lockForDecision(tx, input);
    assertPending(submission);
    const now = deps.clock.now();

    if (submission.kind === 'initial') {
      if (course.status !== 'in_review')
        throw new DomainError('INVALID_STATE', 'El curso ya no está en revisión');
      const ok = await tx.courses.update(
        course.id,
        course.version,
        { status: 'rejected', rejectionReason: reason },
        now,
      );
      if (!ok)
        throw new DomainError(
          'EDIT_CONFLICT',
          'El curso cambió mientras se decidía. Inténtalo de nuevo.',
        );
      await tx.audit.record({
        courseId: course.id,
        actorId: input.directorId,
        action: 'course.rejected',
        before: { status: 'in_review' },
        after: { status: 'rejected', reason },
        requestId: input.requestId,
      });
    } else {
      // Spec 017: el borrador vuelve a edición con el motivo; lo publicado no cambia.
      const draft = await tx.drafts.lock(course.id);
      if (draft) {
        await tx.drafts.save({
          ...draft,
          status: 'editing',
          lastRejectionReason: reason,
          updatedAt: now,
        });
      }
      await tx.audit.record({
        courseId: course.id,
        actorId: input.directorId,
        action: 'course.change_rejected',
        before: draft ? { draft: true } : { proposed: submission.proposed },
        after: { reason },
        requestId: input.requestId,
      });
    }

    await tx.submissions.decide(submission.id, {
      status: 'rejected',
      decidedBy: input.directorId,
      decidedAt: now,
      reason,
    });
    // El docente recibe un correo con el motivo (spec 007): un rechazo no toca lo público, solo emite el evento.
    await tx.outbox.add([
      {
        kind: 'event',
        payload: {
          type: 'course.rejected',
          occurredAt: now.toISOString(),
          requestId: input.requestId,
          payload: {
            courseId: course.id,
            slug: course.slug,
            title: course.title,
            teacherId: course.teacherId,
            kind: submission.kind,
            reason,
          },
        },
      },
    ]);
    return submissionToDto(
      { ...submission, status: 'rejected', decidedBy: input.directorId, decidedAt: now, reason },
      { courseTitle: course.title, teacherName: course.teacherName },
    );
  });
  deps.kick();
  return result;
}
