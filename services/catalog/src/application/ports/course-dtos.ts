import type { CourseStatus } from '../../domain/course.js';
import type { Rating } from '../../domain/rating.js';
import type { SubmissionKind, SubmissionStatus } from '../../domain/submission.js';
import type { AccessWindowDto, CategoryDto, SectionDto } from './catalog-read-model.js';

/** Condiciones nuevas propuestas en un cambio sensible (JSON del contrato). */
export interface ProposedTermsDto {
  modality: 'paid' | 'free_limited';
  priceCents: number | null;
  accessStart: string | null;
  accessEnd: string | null;
  minProgressPct: number | null;
}

export interface PendingChangeDto {
  submissionId: string;
  proposed: ProposedTermsDto;
  submittedAt: string;
}

/** Última decisión sobre un cambio sensible: el docente ve el motivo de un rechazo (FR-013). */
export interface ChangeDecisionDto {
  submissionId: string;
  status: 'approved' | 'rejected';
  reason: string | null;
  decidedAt: string;
}

export interface SubmissionDto {
  id: string;
  courseId: string;
  courseTitle?: string;
  teacherName?: string;
  kind: SubmissionKind;
  status: SubmissionStatus;
  proposed: ProposedTermsDto | null;
  submittedBy: string;
  submittedAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
  reason: string | null;
  /** Spec 015 (FR-028): clases sin video listo del curso; solo en la bandeja de la Dirección. */
  lessonsWithoutVideo?: number;
  /** Spec 017: el cambio propone una versión completa (ver `GET /director/submissions/{id}/diff`). */
  hasDraftChanges: boolean;
}

/** Spec 017 (US7): estado de la versión en borrador de un curso vivo, para su docente. */
export interface DraftSummaryDto {
  status: 'editing' | 'in_review';
  lastRejectionReason: string | null;
  updatedAt: string;
}

/** Spec 017 (US4): fila de auditoría para la Dirección. */
export interface AuditItemDto {
  id: string;
  action: string;
  actorId: string;
  courseId: string | null;
  courseTitle: string | null;
  before: unknown;
  after: unknown;
  createdAt: string;
}

export interface AuditFilter {
  courseId?: string;
  actorId?: string;
  /** Cursos actuales del docente y transferencias donde fue el anterior o el nuevo. */
  teacherId?: string;
  action?: string;
}

export interface ManagedCourseSummaryDto {
  id: string;
  slug: string;
  title: string;
  status: CourseStatus;
  version: number;
  rejectionReason: string | null;
  hasPendingChange: boolean;
  updatedAt: string;
  /** Spec 017: solo en el listado de la Dirección. */
  teacher?: { id: string; name: string };
}

export interface ManagedCourseDto extends ManagedCourseSummaryDto {
  description: string;
  category: CategoryDto;
  teacher: { id: string; name: string };
  modality: 'paid' | 'free_limited';
  priceCents: number | null;
  accessWindow: AccessWindowDto | null;
  durationSeconds: number;
  rating: Rating;
  sections: SectionDto[];
  /** Spec 015 (FR-028): clases sin video listo (aviso al enviar y en la revisión; no impide el envío). */
  lessonsWithoutVideo: number;
  pendingChange: PendingChangeDto | null;
  lastChangeDecision: ChangeDecisionDto | null;
  /**
   * Spec 017: versión en borrador del curso vivo. En la vista del docente dueño, título, descripción, categoría,
   * condiciones y temario muestran el borrador (los alumnos ven lo publicado).
   */
  draft: DraftSummaryDto | null;
  /** Historial de revisiones (FR-021); solo en la vista de la Dirección. */
  submissions?: SubmissionDto[];
}

/** Reseña tal como la ven su autor y la Dirección (la lista pública usa `ReviewDto`). */
export interface ReviewViewDto {
  id: string;
  rating: number;
  comment: string;
  authorName: string;
  createdAt: string;
  editedAt: string | null;
  hidden: boolean;
  /** Solo lo ve la Dirección. */
  hiddenReason?: string | null;
}
