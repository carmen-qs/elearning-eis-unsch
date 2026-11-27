import { DomainError } from '../../domain/errors.js';
import type { UserRecord } from '../ports/user-repository.js';
import type { Deps } from './deps.js';

export async function getMe(deps: Deps, input: { userId: string }): Promise<UserRecord> {
  const user = await deps.users.findById(input.userId);
  if (!user)
    throw new DomainError('SESSION_CLOSED', 'Tu sesión ya no es válida. Inicia sesión de nuevo.');
  return user;
}
