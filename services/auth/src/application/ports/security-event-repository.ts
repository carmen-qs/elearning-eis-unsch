import type { Page } from './session-history-repository.js';
import type { SecurityEventInput, SecurityEventType } from './audit-log.js';

export interface SecurityEventRecord extends SecurityEventInput {
  id: string;
  createdAt: Date;
}

export interface SecurityEventFilter {
  userId?: string;
  type?: SecurityEventType;
  from?: Date;
  to?: Date;
}

export interface SecurityEventRepository {
  list(
    filter: SecurityEventFilter,
    opts: { limit: number; cursor?: string },
  ): Promise<Page<SecurityEventRecord>>;
}
