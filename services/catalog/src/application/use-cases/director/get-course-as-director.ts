import { DomainError } from '../../../domain/errors.js';
import type { ManagedCourseDto } from '../../ports/course-dtos.js';
import type { DirectorDeps } from './deps.js';

/** FR-012, FR-018, FR-021: cualquier curso con su temario completo y el historial de revisiones. */
export async function getCourseAsDirector(
  deps: DirectorDeps,
  input: { courseId: string },
): Promise<ManagedCourseDto> {
  const course = await deps.reader.getManaged(input.courseId, {
    includeHistory: true,
    overlayDraft: false,
  });
  if (!course) throw new DomainError('NOT_FOUND', 'El curso no existe');
  return course;
}
