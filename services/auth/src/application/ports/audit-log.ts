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
  // Spec 017: incorporación de docentes (data-model.md §1.3)
  'teacher_application.submitted',
  'teacher_application.approved',
  'teacher_application.rejected',
  'teacher_invitation.created',
  'teacher_invitation.resent',
  'teacher_invitation.revoked',
  'teacher_invitation.accepted',
  'teacher_invitation.expired',
  'teacher_role.removed',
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
