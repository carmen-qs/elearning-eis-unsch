import { DomainError } from '../../domain/errors.js';
import type { Page, SessionHistoryRecord } from '../ports/session-history-repository.js';
import type { Deps } from './deps.js';
import { reconcileExpiredSessions } from './reconcile-expired-sessions.js';
import { requireDirector } from './require-director.js';

export interface ListSessionsInput {
  actorId: string;
  userId: string;
  limit: number;
  cursor?: string | undefined;
}

/** US6 (FR-022): la Dirección consulta las sesiones de una cuenta, con la marca de sospecha. */
export async function listSessions(
  deps: Deps,
  input: ListSessionsInput,
): Promise<Page<SessionHistoryRecord>> {
  await requireDirector(deps, input.actorId);
  if (!(await deps.users.findById(input.userId))) {
    throw new DomainError('NOT_FOUND', 'No existe una cuenta con ese identificador');
  }
  // Las sesiones caducadas por TTL en Redis dejan su fila abierta: se cierran antes de listar.
  await reconcileExpiredSessions(deps, input.userId);
  return deps.sessionHistory.listByUser(input.userId, {
    limit: input.limit,
    ...(input.cursor ? { cursor: input.cursor } : {}),
  });
}
