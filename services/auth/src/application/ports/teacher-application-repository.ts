import type { ApplicationFields, ApplicationStatus } from '../../domain/teacher-application.js';
import type { UserRecord } from './user-repository.js';

/** `teacher_applications` (spec 017, data-model.md §1.1). */
export interface TeacherApplicationRecord extends ApplicationFields {
  id: string;
  userId: string;
  status: ApplicationStatus;
  rejectionReason: string | null;
  decidedBy: string | null;
  decidedAt: Date | null;
  createdAt: Date;
}

export interface ApplicationWithUser extends TeacherApplicationRecord {
  user: { id: string; name: string; email: string };
}

export interface TeacherApplicationRepository {
  /** Lanza `APPLICATION_PENDING` si ya tiene una pendiente (índice único parcial). */
  create(userId: string, fields: ApplicationFields, now: Date): Promise<TeacherApplicationRecord>;
  findById(id: string): Promise<TeacherApplicationRecord | null>;
  /** La más reciente de la cuenta. */
  latestForUser(userId: string): Promise<TeacherApplicationRecord | null>;
  /** De la más antigua a la más reciente (FR-005). */
  list(
    filter: { status: ApplicationStatus },
    opts: { limit: number; cursor?: string },
  ): Promise<{ items: ApplicationWithUser[]; nextCursor: string | null }>;
  /**
   * En una transacción: `WHERE status='pending'`, pasa la cuenta a docente (`role_changes.source = application`) si
   * aún no lo es. `null` si ya estaba resuelta (otra decisión ganó).
   */
  approve(
    id: string,
    decidedBy: string,
    now: Date,
  ): Promise<{ application: TeacherApplicationRecord; user: UserRecord } | null>;
  /** `WHERE status='pending'`; `null` si ya estaba resuelta. */
  reject(
    id: string,
    reason: string,
    decidedBy: string,
    now: Date,
  ): Promise<TeacherApplicationRecord | null>;
}
