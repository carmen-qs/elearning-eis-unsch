import { DomainError } from '../../../domain/errors.js';
import type { ManagedCourseDto } from '../../ports/course-dtos.js';
import { NOT_FOUND, type TeacherDeps } from './deps.js';

/** Curso propio con temario, motivo de rechazo, cambio pendiente y última decisión (FR-016). */
export async function getMyCourse(
  deps: TeacherDeps,
  input: { teacherId: string; courseId: string },
): Promise<ManagedCourseDto> {
  const course = await deps.reader.getManaged(input.courseId);
  if (!course || course.teacher.id !== input.teacherId)
    throw new DomainError('NOT_FOUND', NOT_FOUND);
  return course;
}
