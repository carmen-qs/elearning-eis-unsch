import type { CourseStatus } from '../../../domain/course.js';
import type { TeacherDeps } from './deps.js';

/** FR-016: "mis cursos" con su estado; nunca los de otros docentes. Lee del primario. */
export function listMyCourses(
  deps: TeacherDeps,
  input: { teacherId: string; status?: CourseStatus; cursor?: string; limit: number },
) {
  return deps.reader.listByTeacher(input.teacherId, {
    ...(input.status ? { status: input.status } : {}),
    ...(input.cursor ? { cursor: input.cursor } : {}),
    limit: input.limit,
  });
}
