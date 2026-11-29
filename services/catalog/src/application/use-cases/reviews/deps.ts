import { DomainError } from '../../../domain/errors.js';
import { isHidden, type Review } from '../../../domain/review.js';
import type { Clock } from '../../ports/clock.js';
import type { ReviewViewDto } from '../../ports/course-dtos.js';
import type { CourseReader, CourseRef, UnitOfWork } from '../../ports/course-repository.js';
import type { EnrollmentChecker } from '../../ports/enrollment-checker.js';
import type { OutboxEntry } from '../../ports/outbox.js';

export interface ReviewDeps {
  uow: UnitOfWork;
  /** Lecturas del primario (justo después de escribir no se puede leer de la réplica). */
  reader: CourseReader;
  enrollments: EnrollmentChecker;
  clock: Clock;
  newId: () => string;
  kick: () => void;
}

/** El estudiante autenticado: `sub` y `name` del JWT. */
export interface Student {
  id: string;
  name: string;
}

export const COURSE_NOT_FOUND = 'El curso no existe o no está disponible';

/** Solo los cursos publicados admiten reseñas; el resto responde como si no existiera (FR-002). */
export async function publishedCourse(reader: CourseReader, slug: string): Promise<CourseRef> {
  const course = await reader.courseRefBySlug(slug);
  if (!course || course.status !== 'published')
    throw new DomainError('NOT_FOUND', COURSE_NOT_FOUND);
  return course;
}

/** La reseña como la ve su autor (sin el motivo de ocultamiento) o la Dirección (con él). */
export function reviewView(r: Review, forDirector = false): ReviewViewDto {
  return {
    id: r.id,
    rating: r.rating,
    comment: r.comment,
    authorName: r.authorName,
    createdAt: r.createdAt.toISOString(),
    editedAt: r.editedAt ? r.editedAt.toISOString() : null,
    hidden: isHidden(r),
    ...(forDirector ? { hiddenReason: r.hiddenReason } : {}),
  };
}

/** Evento `course.reviewed` (contracts/redis-and-events.md): sin comentario ni nombre del estudiante. */
export function reviewedEvent(
  deps: Pick<ReviewDeps, 'clock'>,
  course: Pick<CourseRef, 'id' | 'slug' | 'teacherId'>,
  review: Pick<Review, 'id' | 'rating'>,
  action: 'created' | 'edited' | 'hidden' | 'shown',
  requestId: string,
): OutboxEntry {
  return {
    kind: 'event',
    payload: {
      type: 'course.reviewed',
      occurredAt: deps.clock.now().toISOString(),
      requestId,
      payload: {
        courseId: course.id,
        slug: course.slug,
        teacherId: course.teacherId,
        reviewId: review.id,
        rating: review.rating,
        action,
      },
    },
  };
}
