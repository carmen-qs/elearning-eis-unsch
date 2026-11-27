import { DomainError } from '../../../domain/errors.js';
import {
  MAX_HIDDEN_REASON_LENGTH,
  assertCanHide,
  assertCanShow,
  deltaOnHide,
  deltaOnShow,
} from '../../../domain/review.js';
import { requireReason } from '../../../domain/submission.js';
import type { ReviewViewDto } from '../../ports/course-dtos.js';
import type { OutboxEntry } from '../../ports/outbox.js';
import { reviewView } from '../reviews/deps.js';
import type { DirectorDeps } from './deps.js';

export interface SetVisibilityInput {
  directorId: string;
  requestId: string;
  reviewId: string;
  hidden: boolean;
  /** Obligatorio al ocultar. */
  reason?: string | undefined;
}

/**
 * FR-032: la Dirección oculta una reseña inapropiada indicando el motivo, o vuelve a mostrarla. Una
 * reseña oculta deja de verse y de contar en el promedio (se ajusta en la misma transacción) y, a
 * diferencia de crear o editar, **sí** invalida el listado y el detalle: es una decisión de
 * moderación que debe verse enseguida.
 */
export async function setReviewVisibility(
  deps: DirectorDeps,
  input: SetVisibilityInput,
): Promise<ReviewViewDto> {
  const reason = input.hidden ? requireReason(input.reason) : null;
  if (reason !== null && reason.length > MAX_HIDDEN_REASON_LENGTH) {
    throw new DomainError('VALIDATION_ERROR', 'Los datos enviados no son válidos', [
      {
        campo: 'reason',
        motivo: `El motivo no puede superar ${MAX_HIDDEN_REASON_LENGTH} caracteres`,
      },
    ]);
  }

  const result = await deps.uow.run(async (tx) => {
    // Mismo orden de bloqueo que al editar una reseña: reseña y luego curso.
    const review = await tx.reviews.lockById(input.reviewId);
    if (!review) throw new DomainError('NOT_FOUND', 'La reseña no existe');
    const course = await tx.courses.lock(review.courseId);
    if (!course) throw new DomainError('NOT_FOUND', 'El curso de la reseña no existe');
    const now = deps.clock.now();

    if (input.hidden) assertCanHide(review);
    else assertCanShow(review);
    const delta = input.hidden ? deltaOnHide(review) : deltaOnShow(review);

    const patch = input.hidden
      ? { hiddenAt: now, hiddenBy: input.directorId, hiddenReason: reason }
      : { hiddenAt: null, hiddenBy: null, hiddenReason: null };
    await tx.reviews.update(review.id, patch);
    await tx.reviews.adjustRating(course.id, delta);
    await tx.audit.record({
      courseId: course.id,
      actorId: input.directorId,
      action: input.hidden ? 'review.hidden' : 'review.shown',
      before: { hidden: !input.hidden },
      after: input.hidden ? { hidden: true, reason } : { hidden: false },
      requestId: input.requestId,
    });

    const outbox: OutboxEntry[] = [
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
          type: 'course.reviewed',
          occurredAt: now.toISOString(),
          requestId: input.requestId,
          payload: {
            courseId: course.id,
            slug: course.slug,
            teacherId: course.teacherId,
            reviewId: review.id,
            rating: review.rating,
            action: input.hidden ? 'hidden' : 'shown',
          },
        },
      },
    ];
    await tx.outbox.add(outbox);
    return { ...review, ...patch };
  });

  deps.kick();
  return reviewView(result, true);
}
