export type SessionEndReason =
  'logout' | 'limit_exceeded' | 'password_reset' | 'expired' | 'token_reuse';

export interface SessionHistoryRecord {
  id: string;
  userId: string;
  device: string;
  ip: string;
  country: string | null;
  createdAt: Date;
  endedAt: Date | null;
  endReason: SessionEndReason | null;
  suspicious: boolean;
  suspiciousAt: Date | null;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface SessionHistoryRepository {
  open(
    record: Omit<SessionHistoryRecord, 'endedAt' | 'endReason' | 'suspicious' | 'suspiciousAt'>,
  ): Promise<void>;
  close(ids: string[], reason: SessionEndReason, at: Date): Promise<void>;
  findOpenByUser(userId: string): Promise<SessionHistoryRecord[]>;
  markSuspicious(ids: string[], at: Date): Promise<void>;
  listByUser(
    userId: string,
    opts: { limit: number; cursor?: string },
  ): Promise<Page<SessionHistoryRecord>>;
}
