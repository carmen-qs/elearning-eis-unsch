import { DomainError } from '../../domain/errors.js';
import type { Role } from '../../domain/role.js';
import type { UserRecord } from '../ports/user-repository.js';
import type { Deps, RequestContext } from './deps.js';
import { requireDirector } from './require-director.js';
import { assertNoActiveCourses } from './teacher-onboarding/teachers.js';

export interface ChangeRoleInput extends RequestContext {
  actorId: string;
  targetId: string;
  role: Role;
}

/** US7: la Dirección asigna el rol de una cuenta y el cambio queda registrado (FR-017, FR-019). */
export async function changeRole(deps: Deps, input: ChangeRoleInput): Promise<UserRecord> {
  await requireDirector(deps, input.actorId);

  const target = await deps.users.findById(input.targetId);
  if (!target) throw new DomainError('NOT_FOUND', 'No existe una cuenta con ese identificador');
  if (target.role === input.role) {
    throw new DomainError('VALIDATION_ERROR', 'La cuenta ya tiene ese rol');
  }

  // Spec 017 (FR-014): igual que `DELETE /director/teachers/{id}`, no se quita el rol a quien tiene cursos activos.
  if (target.role === 'teacher') await assertNoActiveCourses(deps, target.id);

  const from = target.role;
  const updated = await deps.roleChanges.change({
    targetUserId: target.id,
    changedBy: input.actorId,
    toRole: input.role,
    source: 'manual',
  });
  await deps.audit.record({
    type: 'role_changed',
    userId: target.id,
    ip: input.ip,
    requestId: input.requestId,
    metadata: { changedBy: input.actorId, from, to: input.role },
  });
  return updated;
}
