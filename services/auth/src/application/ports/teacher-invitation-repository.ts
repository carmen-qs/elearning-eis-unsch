import type { InvitationStatus } from '../../domain/teacher-invitation.js';
import type { Page } from './session-history-repository.js';
import type { NewUser, UserRecord } from './user-repository.js';

/** `teacher_invitations` (spec 017, data-model.md §1.2). El token en claro nunca se guarda. */
export interface TeacherInvitationRecord {
  id: string;
  email: string;
  name: string;
  tokenHash: string;
  /** Estado guardado; el efectivo lo calcula `effectiveStatus`. */
  status: InvitationStatus;
  expiresAt: Date;
  invitedBy: string;
  resendCount: number;
  lastSentAt: Date;
  acceptedUserId: string | null;
  acceptedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
}

export interface NewTeacherInvitation {
  email: string;
  name: string;
  tokenHash: string;
  expiresAt: Date;
  invitedBy: string;
  now: Date;
}

export type AcceptAs = { userId: string } | { newUser: NewUser };

export interface TeacherInvitationRepository {
  /** Lanza `INVITATION_PENDING` si ya hay una pendiente para el correo (índice único parcial). */
  create(input: NewTeacherInvitation): Promise<TeacherInvitationRecord>;
  findById(id: string): Promise<TeacherInvitationRecord | null>;
  findByTokenHash(tokenHash: string): Promise<TeacherInvitationRecord | null>;
  /** Con `status`, el efectivo (`expired` incluye las pendientes vencidas). Más recientes primero. */
  list(
    filter: { status?: InvitationStatus; now: Date },
    opts: { limit: number; cursor?: string },
  ): Promise<Page<TeacherInvitationRecord>>;
  /** `pending | expired → pending` con token y vencimiento nuevos; `null` si ya no se puede. */
  renew(
    id: string,
    tokenHash: string,
    expiresAt: Date,
    now: Date,
  ): Promise<TeacherInvitationRecord | null>;
  /** Solo una pendiente no vencida; `null` si no. */
  revoke(id: string, now: Date): Promise<TeacherInvitationRecord | null>;
  /**
   * En una transacción: consume la invitación (`WHERE status='pending' AND expires_at > now`), crea la cuenta o la
   * pasa a docente (`role_changes.source = invitation`, autor: quien invitó) y cierra su postulación pendiente como
   * `approved_by_invitation`. `null` si otra petición la consumió antes. Lanza `EMAIL_IN_USE` si la cuenta nueva
   * choca con una existente.
   */
  accept(invitation: TeacherInvitationRecord, as: AcceptAs, now: Date): Promise<UserRecord | null>;
  /** Marca `expired` las pendientes vencidas; devuelve las afectadas. */
  expireDue(now: Date): Promise<TeacherInvitationRecord[]>;
}
