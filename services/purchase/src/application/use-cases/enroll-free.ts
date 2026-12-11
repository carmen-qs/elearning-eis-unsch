import { randomUUID } from 'node:crypto';
import { windowState } from '../../domain/access-window.js';
import { DomainError } from '../../domain/errors.js';
import { enrollmentCreated, enrollmentExpired } from '../events.js';
import {
  CourseDirectoryUnavailableError,
  type AppLogger,
  type Clock,
  type CourseDirectory,
  type EnrollmentRecord,
  type UnitOfWork,
} from '../ports/index.js';
import { toEnrollmentView } from '../views.js';
import { unavailable } from './purchase-course.js';

export interface EnrollDeps {
  uow: UnitOfWork;
  courses: CourseDirectory;
  clock: Clock;
  newId?: () => string;
  kick?: () => void;
}

export class EnrollFreeUseCase {
  constructor(private readonly d: EnrollDeps) {}

  async execute(input: { userId: string; courseSlug: string; requestId: string }) {
    const { uow, courses, clock } = this.d;
    let course;
    try {
      course = await courses.getBySlug(input.courseSlug);
    } catch (err) {
      if (err instanceof CourseDirectoryUnavailableError) throw unavailable();
      throw err;
    }
    if (!course) throw new DomainError('NOT_FOUND', 'El curso no está disponible');
    if (!course.available) {
      throw new DomainError('COURSE_NOT_AVAILABLE', 'Este curso aún no está disponible');
    }
    if (course.modality !== 'free_limited' || !course.accessWindow) {
      throw new DomainError('COURSE_NOT_FREE', 'Este curso no es gratuito: debes comprarlo');
    }
    const now = clock.now();
    const window = course.accessWindow;

    const result = await uow.run(async (tx) => {
      // DA-004: quien ya tuvo la inscripción la conserva (vigente o vencida); no se reinscribe.
      const existing = await tx.enrollments.find(input.userId, course.id);
      if (existing) return { created: false, enrollment: existing };

      const state = windowState(window, now);
      if (state === 'upcoming') {
        throw new DomainError(
          'ACCESS_WINDOW_NOT_STARTED',
          `La inscripción gratuita abre el ${window.start.toISOString()}`,
          {
            start: window.start.toISOString(),
            end: window.end.toISOString(),
          },
        );
      }
      if (state === 'closed') {
        throw new DomainError(
          'ACCESS_WINDOW_CLOSED',
          `La ventana de acceso gratuito cerró el ${window.end.toISOString()}`,
          {
            start: window.start.toISOString(),
            end: window.end.toISOString(),
          },
        );
      }
      const fresh: EnrollmentRecord = {
        id: (this.d.newId ?? randomUUID)(),
        userId: input.userId,
        courseId: course.id,
        courseSlug: course.slug,
        type: 'FREE',
        paymentId: null,
        expiresAt: window.end,
        createdAt: now,
      };
      if (!(await tx.enrollments.insert(fresh))) {
        const winner = await tx.enrollments.find(input.userId, course.id);
        return { created: false, enrollment: winner ?? fresh };
      }
      await tx.outbox.add([enrollmentCreated(fresh, input.requestId, now)]);
      return { created: true, enrollment: fresh };
    });
    if (result.created) this.d.kick?.();
    return {
      created: result.created,
      enrollment: toEnrollmentView(result.enrollment, clock.now()),
    };
  }
}

/** Publica `enrollment.expired` una sola vez por inscripción gratuita vencida (FR-009). */
export class ExpireFreeEnrollmentsUseCase {
  constructor(
    private readonly d: { uow: UnitOfWork; clock: Clock; logger: AppLogger; kick?: () => void },
  ) {}

  async execute(limit = 100): Promise<number> {
    const now = this.d.clock.now();
    const count = await this.d.uow.run(async (tx) => {
      const due = await tx.enrollments.claimExpired(now, limit);
      if (due.length > 0) {
        await tx.outbox.add(due.map((e) => enrollmentExpired(e, 'expiry-job', now)));
      }
      return due.length;
    });
    if (count > 0) {
      this.d.logger.info({ count }, 'inscripciones gratuitas vencidas');
      this.d.kick?.();
    }
    return count;
  }
}
