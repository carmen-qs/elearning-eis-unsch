import { DomainError } from '../../../domain/errors.js';
import type { Clock } from '../../ports/clock.js';
import type { CourseReader, CourseRecord, Tx, UnitOfWork } from '../../ports/course-repository.js';
import type { Submission } from '../../../domain/submission.js';
import type { TeacherDirectory } from '../../ports/teacher-directory.js';

export interface DirectorDeps {
  uow: UnitOfWork;
  reader: CourseReader;
  clock: Clock;
  newId: () => string;
  /** Despierta al relé del outbox justo tras confirmar una escritura que encoló filas. */
  kick: () => void;
  /** Spec 017 (US3): valida el destino de una transferencia en auth. */
  teachers: TeacherDirectory;
}

export interface DecisionInput {
  /** `sub` del JWT de la Dirección. */
  directorId: string;
  submissionId: string;
  requestId: string;
  /** Spec 017 (FR-026): el primer envío puede aprobarse como «Próximamente». */
  as?: 'published' | 'coming_soon';
}

/**
 * Bloquea **primero el curso y luego la revisión** (el mismo orden que usa el docente) para no
 * provocar interbloqueos, y comprueba que quien decide no sea el autor del curso (FR-017).
 */
export async function lockForDecision(
  tx: Tx,
  input: DecisionInput,
): Promise<{ submission: Submission; course: CourseRecord }> {
  const found = await tx.submissions.findById(input.submissionId);
  if (!found) throw new DomainError('NOT_FOUND', 'El envío no existe');
  const course = await tx.courses.lock(found.courseId);
  if (!course) throw new DomainError('NOT_FOUND', 'El curso del envío no existe');
  const submission = await tx.submissions.lock(input.submissionId);
  if (!submission) throw new DomainError('NOT_FOUND', 'El envío no existe');
  if (course.teacherId === input.directorId) {
    throw new DomainError(
      'FORBIDDEN',
      'No puedes decidir sobre tu propio curso: lo hace otra persona de la Dirección',
    );
  }
  return { submission, course };
}
