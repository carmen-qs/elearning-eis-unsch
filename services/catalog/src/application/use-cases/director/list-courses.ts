import type { CourseStatus } from '../../../domain/course.js';
import type { DirectorDeps } from './deps.js';

/** Spec 017 (US3, US5): cualquier curso, de cualquier docente y estado, del más reciente al más antiguo. */
export function listCoursesAsDirector(
  deps: DirectorDeps,
  input: { status?: CourseStatus; q?: string; cursor?: string; limit: number },
) {
  return deps.reader.listManaged({
    ...(input.status ? { status: input.status } : {}),
    ...(input.q?.trim() ? { q: input.q.trim() } : {}),
    ...(input.cursor ? { cursor: input.cursor } : {}),
    limit: input.limit,
  });
}
