import { DomainError } from '../../../domain/errors.js';
import type { ActiveCourse } from '../../ports/catalog-teacher-courses.js';
import type { UserRecord } from '../../ports/user-repository.js';
import type { Deps, RequestContext } from '../deps.js';
import { requireDirector } from '../require-director.js';

export async function listTeachers(
  deps: Deps,
  input: { actorId: string; q?: string; limit: number; cursor?: string },
) {
  await requireDirector(deps, input.actorId);
  return deps.users.listTeachers(
    { ...(input.q ? { q: input.q } : {}) },
    { limit: input.limit, ...(input.cursor ? { cursor: input.cursor } : {}) },
  );
}

/**
 * Spec 017 (R-05, FR-014): no se quita el rol a quien tiene cursos publicados, en revisión o «Próximamente».
 * Si el catálogo no responde, no se arriesga: 503 `CATALOG_UNAVAILABLE`.
 */
export async function assertNoActiveCourses(deps: Deps, teacherId: string): Promise<void> {
  const courses: ActiveCourse[] = await deps.catalogCourses.activeCourses(teacherId);
  if (courses.length > 0) {
    throw new DomainError(
      'TEACHER_HAS_ACTIVE_COURSES',
      'El docente tiene cursos activos: transfiérelos o retíralos antes de quitarle el rol',
      { courses },
    );
  }
}

/** Spec 017 (US2, FR-013 a FR-015): pasa a alumno; sus compras, certificados y cursos se conservan. */
export async function removeTeacherRole(
  deps: Deps,
  input: RequestContext & { actorId: string; userId: string },
): Promise<UserRecord> {
  const actor = await requireDirector(deps, input.actorId);
  const target = await deps.users.findById(input.userId);
  if (!target) throw new DomainError('NOT_FOUND', 'No existe una cuenta con ese identificador');
  if (target.role !== 'teacher') throw new DomainError('NOT_A_TEACHER', 'La cuenta no es docente');
  await assertNoActiveCourses(deps, target.id);
  const updated = await deps.roleChanges.change({
    targetUserId: target.id,
    changedBy: actor.id,
    toRole: 'student',
    source: 'removal',
  });
  // El token de acceso lleva el rol: se cierran las sesiones para que no siga actuando como docente.
  const closed = await deps.sessions.revokeAll(target.id);
  await deps.sessionHistory.close(closed, 'role_changed', deps.clock.now());
  await deps.audit.record({
    type: 'teacher_role.removed',
    userId: target.id,
    ip: input.ip,
    requestId: input.requestId,
    metadata: { actorId: actor.id, targetUserId: target.id },
  });
  return updated;
}
