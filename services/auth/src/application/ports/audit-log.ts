/** data-model.md `security_events.type` */
export const SECURITY_EVENT_TYPES = [
  'register',
  'login_ok',
  'login_failed',
  'login_blocked',
  'logout',
  'session_evicted',
  'session_suspicious',
  'password_reset_requested',
  'password_reset_done',
  'email_verified',
  'role_changed',
  'token_reuse',
] as const;
export type SecurityEventType = (typeof SECURITY_EVENT_TYPES)[number];

export interface SecurityEventInput {
  type: SecurityEventType;
  userId?: string | null;
  ip: string;
  requestId: string;
  /** Nunca contraseñas ni tokens. */
  metadata?: Record<string, unknown>;
}

export interface AuditLog {
  record(event: SecurityEventInput): Promise<void>;
}
