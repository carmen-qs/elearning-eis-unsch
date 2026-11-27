import { DomainError } from '../../../domain/errors.js';
import { deltaOnCreate, parseReview, type Review } from '../../../domain/review.js';
import type { ReviewViewDto } from '../../ports/course-dtos.js';
import {
  publishedCourse,
  reviewedEvent,
  reviewView,
  type ReviewDeps,
  type Student,
} from './deps.js';

export interface CreateReviewInput {
  student: Student;
  requestId: string;
  slug: string;
  rating: number;
  comment: string;
}

/**
 * FR-022, FR-023: un estudiante **inscrito** deja una única reseña por curso. Suma su valoración a
 * `courses.rating_sum`/`rating_count` en la misma transacción. Crear una reseña **no** invalida el
 * listado ni el detalle (el promedio se pone al día por TTL, ≤ 5 min, FR-028): si no, un curso
 * popular vaciaría la caché del listado a cada reseña. Sí emite `course.reviewed`.
 */
export async function createReview(
  deps: ReviewDeps,
  input: CreateReviewInput,
): Promise<ReviewViewDto> {
  const { rating, comment } = parseReview(input);
  const course = await publishedCourse(deps.reader, input.slug);
  if (!(await deps.enrollments.isEnrolled(input.student.id, course.id))) {
    throw new DomainError(
      'NOT_ENROLLED',
      'Solo los estudiantes inscritos en el curso pueden dejar una reseña',
    );
  }

  const review: Review = {
    id: deps.newId(),
    courseId: course.id,
    studentId: input.student.id,
    authorName: input.student.name,
    rating,
    comment,
    createdAt: deps.clock.now(),
    editedAt: null,
    hiddenAt: null,
    hiddenBy: null,
    hiddenReason: null,
  };

  await deps.uow.run(async (tx) => {
    if (await tx.reviews.lockMine(course.id, input.student.id)) {
      throw new DomainError('REVIEW_EXISTS', 'Ya reseñaste este curso: edita tu reseña existente');
    }
    await tx.reviews.insert(review);
    await tx.reviews.adjustRating(course.id, deltaOnCreate(rating));
    await tx.outbox.add([reviewedEvent(deps, course, review, 'created', input.requestId)]);
  });
  deps.kick();
  return reviewView(review);
}
