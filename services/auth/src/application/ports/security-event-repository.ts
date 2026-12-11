import type { Page } from './session-history-repository.js';
import type { SecurityEventInput, SecurityEventType } from './audit-log.js';

export interface SecurityEventRecord extends SecurityEventInput {
  id: string;
  createdAt: Date;
}

export interface SecurityEventFilter {
  userId?: string;
  type?: SecurityEventType;
  /** Spec 017 (US4): solo estos tipos. */
  types?: readonly SecurityEventType[];
  /** Spec 017 (US4): eventos donde la persona es el destino (`userId`) o quien actuó (`metadata.actorId`). */
  involving?: string;
  from?: Date;
  to?: Date;
}

export interface SecurityEventRepository {
  list(
    filter: SecurityEventFilter,
    opts: { limit: number; cursor?: string },
  ): Promise<Page<SecurityEventRecord>>;
}
