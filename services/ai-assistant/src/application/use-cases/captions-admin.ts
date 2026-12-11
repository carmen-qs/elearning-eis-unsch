import { DomainError } from '../../domain/errors.js';
import type { CaptionsRepository, Clock, CourseOwners } from '../ports/index.js';

export interface CaptionsAdminDeps {
  repo: CaptionsRepository;
  owners: CourseOwners;
  clock: Clock;
}

interface Actor {
  userId: string;
  role: 'teacher' | 'director';
  courseId: string;
}

/** Estado de los subtítulos y reintento manual: la docente dueña del curso o la Dirección. */
export class CaptionsAdminUseCase {
  constructor(private readonly d: CaptionsAdminDeps) {}

  private async authorize(a: Actor) {
    if (a.role === 'director') return;
    let owner: string | null;
    try {
      owner = await this.d.owners.teacherOf(a.courseId);
    } catch {
      throw new DomainError(
        'SERVICE_UNAVAILABLE',
        'El servicio no está disponible temporalmente. Inténtalo de nuevo en unos segundos.',
      );
    }
    if (owner !== a.userId) {
      throw new DomainError(
        'FORBIDDEN',
        'Solo la docente del curso o la Dirección pueden ver esto',
      );
    }
  }

  async status(a: Actor) {
    await this.authorize(a);
    const rows = await this.d.repo.listCourse(a.courseId);
    return {
      lessons: rows.map((r) => ({
        lessonId: r.lessonId,
        status: r.status,
        attempts: r.attempts,
        nextAttemptAt: r.nextAttemptAt?.toISOString() ?? null,
        lastError: r.lastError,
      })),
    };
  }

  async retry(a: Actor & { lessonId: string }) {
    await this.authorize(a);
    const r = await this.d.repo.retry(a.courseId, a.lessonId, this.d.clock.now());
    if (r === 'not_found')
      throw new DomainError('NOT_FOUND', 'Esta clase no tiene subtítulos en proceso');
    if (r === 'not_failed') {
      throw new DomainError(
        'CAPTIONS_NOT_FAILED',
        'Solo se pueden reintentar subtítulos que fallaron',
      );
    }
  }
}
