import { DomainError } from './errors.js';
import type { CourseTerms } from './course.js';
import type { CourseDraftContent } from './course-draft.js';

/** `data-model.md` `submissions.kind` */
export type SubmissionKind = 'initial' | 'change';
/** `data-model.md` `submissions.status` */
export type SubmissionStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn';

/** Revisión: un envío inicial o un cambio sensible de un curso publicado. */
export interface Submission {
  id: string;
  courseId: string;
  kind: SubmissionKind;
  status: SubmissionStatus;
  /**
   * Solo `change` (`data-model.md` `submissions.proposed`). Spec 017: la versión completa del curso
   * (`CourseDraftContent`); los cambios anteriores a la spec traen solo las condiciones (`CourseTerms`).
   */
  proposed: CourseTerms | CourseDraftContent | null;
  submittedBy: string;
  submittedAt: Date;
  decidedBy: string | null;
  decidedAt: Date | null;
  /** Obligatorio en un rechazo (`data-model.md` `submissions.reason`). */
  reason: string | null;
}

/** Solo un envío pendiente se puede decidir o retirar. */
export function assertPending(s: Pick<Submission, 'status'>): void {
  if (s.status !== 'pending') {
    throw new DomainError('INVALID_STATE', 'Este envío ya fue resuelto y no admite más decisiones');
  }
}

/** Una sola revisión pendiente por curso (índice único parcial en la base de datos). */
export function assertNoPending(pending: Submission | null): void {
  if (pending) {
    throw new DomainError(
      'CHANGE_ALREADY_PENDING',
      'Ya hay un cambio en revisión para este curso: retíralo antes de proponer otro',
    );
  }
}

/** Motivo obligatorio y no vacío al rechazar (FR-019). */
export function requireReason(reason: string | undefined | null): string {
  const r = (reason ?? '').trim();
  if (r === '') {
    throw new DomainError('VALIDATION_ERROR', 'Los datos enviados no son válidos', [
      { campo: 'reason', motivo: 'Indica el motivo del rechazo' },
    ]);
  }
  return r;
}

/** Spec 017: el cambio propone una versión completa del curso (y no solo condiciones). */
export const isDraftContent = (p: Submission['proposed']): p is CourseDraftContent =>
  p !== null && typeof p === 'object' && 'sections' in p;
