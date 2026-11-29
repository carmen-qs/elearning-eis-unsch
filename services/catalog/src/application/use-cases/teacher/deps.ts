import { DomainError } from '../../../domain/errors.js';
import type { Issue } from '../../../domain/course.js';
import type { Clock } from '../../ports/clock.js';
import type { CourseReader, CourseRecord, Tx, UnitOfWork } from '../../ports/course-repository.js';
import type { EnrollmentChecker } from '../../ports/enrollment-checker.js';

export interface TeacherDeps {
  uow: UnitOfWork;
  /** Lecturas de gestión: del primario. */
  reader: CourseReader;
  enrollments: EnrollmentChecker;
  clock: Clock;
  newId: () => string;
  /** Sufijo aleatorio del slug (6 caracteres). */
  newSuffix: () => string;
  /** Despierta al relé del outbox justo tras confirmar una escritura que encoló filas. */
  kick: () => void;
}

/** El docente autenticado: `sub` y `name` del JWT (nunca del cuerpo de la petición). */
export interface Actor {
  id: string;
  name: string;
}

export interface RequestContext {
  requestId: string;
}

export const validationError = (issues: Issue[]) =>
  new DomainError('VALIDATION_ERROR', 'Los datos enviados no son válidos', issues);

const NOT_FOUND = 'El curso no existe';

/**
 * Bloquea el curso y comprueba que sea del docente. Uno ajeno responde igual que uno inexistente
 * (no se revela que existe).
 */
export async function lockOwned(
  tx: Tx,
  courseId: string,
  teacherId: string,
): Promise<CourseRecord> {
  const course = await tx.courses.lock(courseId);
  if (!course || course.teacherId !== teacherId) throw new DomainError('NOT_FOUND', NOT_FOUND);
  return course;
}

/** Bloqueo optimista (research R-12): la versión que leyó el cliente debe ser la vigente. */
export function assertVersion(course: CourseRecord, expected: number): void {
  if (course.version !== expected) {
    throw new DomainError(
      'EDIT_CONFLICT',
      'El curso cambió desde que lo abriste. Recarga la página para ver la versión vigente.',
    );
  }
}

export { NOT_FOUND };
