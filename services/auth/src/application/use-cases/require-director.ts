import { DomainError } from '../../domain/errors.js';
import { canAssignRoles } from '../../domain/role.js';
import type { UserRecord } from '../ports/user-repository.js';
import type { Deps } from './deps.js';

/**
 * FR-017/FR-023: solo la Dirección. El rol se vuelve a leer del primario en vez de fiarse del
 * claim del token, que puede tener hasta 15 min de antigüedad (una Dirección degradada no actúa).
 */
export async function requireDirector(deps: Deps, actorId: string): Promise<UserRecord> {
  const actor = await deps.users.findById(actorId);
  if (!actor || !canAssignRoles(actor.role)) {
    throw new DomainError('FORBIDDEN', 'No tienes permiso para realizar esta acción');
  }
  return actor;
}
