import { DomainError } from '../../../domain/errors.js';
import { deltaOnEdit, parseReview } from '../../../domain/review.js';
import type { ReviewViewDto } from '../../ports/course-dtos.js';
import {
  publishedCourse,
  reviewedEvent,
  reviewView,
  type ReviewDeps,
  type Student,
} from './deps.js';

export interface UpdateMyReviewInput {
  student: Student;
  requestId: string;
  slug: string;
  rating: number;
  comment: string;
}

/**
 * FR-023, FR-024: el estudiante edita su propia reseña. Queda marcada como editada y la nueva
 * valoración **sustituye** a la anterior en el promedio (nunca se suma). Una reseña oculta por la
 * Dirección se puede editar, pero sigue oculta y no cuenta.
 */
export async function updateMyReview(
  deps: ReviewDeps,
  input: UpdateMyReviewInput,
): Promise<ReviewViewDto> {
  const { rating, comment } = parseReview(input);
  const course = await publishedCourse(deps.reader, input.slug);

  const updated = await deps.uow.run(async (tx) => {
    const review = await tx.reviews.lockMine(course.id, input.student.id);
    if (!review) throw new DomainError('NOT_FOUND', 'Todavía no has reseñado este curso');
    const editedAt = deps.clock.now();
    const delta = deltaOnEdit(review, rating);
    await tx.reviews.update(review.id, { rating, comment, editedAt });
    if (delta.sum !== 0 || delta.count !== 0) await tx.reviews.adjustRating(course.id, delta);
    const next = { ...review, rating, comment, editedAt };
    await tx.outbox.add([reviewedEvent(deps, course, next, 'edited', input.requestId)]);
    return next;
  });
  deps.kick();
  return reviewView(updated);
}
