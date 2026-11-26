import { DomainError } from '../../domain/errors.js';
import type { SecurityEventType } from '../ports/audit-log.js';
import type { Page } from '../ports/session-history-repository.js';
import type { SecurityEventRecord } from '../ports/security-event-repository.js';
import type { Deps } from './deps.js';
import { requireDirector } from './require-director.js';

export interface ListSecurityEventsInput {
  actorId: string;
  userId?: string | undefined;
  type?: SecurityEventType | undefined;
  from?: Date | undefined;
  to?: Date | undefined;
  limit: number;
  cursor?: string | undefined;
}

/** US7 (FR-023): consulta paginada y filtrada de eventos de seguridad, solo para la Dirección. */
export async function listSecurityEvents(
  deps: Deps,
  input: ListSecurityEventsInput,
): Promise<Page<SecurityEventRecord>> {
  await requireDirector(deps, input.actorId);
  if (input.from && input.to && input.from > input.to) {
    throw new DomainError('VALIDATION_ERROR', 'La fecha inicial no puede ser posterior a la final');
  }
  return deps.securityEvents.list(
    {
      ...(input.userId ? { userId: input.userId } : {}),
      ...(input.type ? { type: input.type } : {}),
      ...(input.from ? { from: input.from } : {}),
      ...(input.to ? { to: input.to } : {}),
    },
    { limit: input.limit, ...(input.cursor ? { cursor: input.cursor } : {}) },
  );
}
