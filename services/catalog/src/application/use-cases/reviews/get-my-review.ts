import { DomainError } from '../../../domain/errors.js';
import type { ReviewViewDto } from '../../ports/course-dtos.js';
import { publishedCourse, reviewView, type ReviewDeps } from './deps.js';

/** La reseña propia (también si está oculta, con su estado) para prellenar el formulario de edición. */
export async function getMyReview(
  deps: ReviewDeps,
  input: { studentId: string; slug: string },
): Promise<ReviewViewDto> {
  const course = await publishedCourse(deps.reader, input.slug);
  const review = await deps.reader.findReview(course.id, input.studentId);
  if (!review) throw new DomainError('NOT_FOUND', 'Todavía no has reseñado este curso');
  return reviewView(review);
}
