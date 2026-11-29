import { DomainError } from '../../domain/errors.js';
import type { AuthRole } from '@eis/shared';
import type { Clock, CourseOwners, QuestionStats } from '../ports/index.js';

const WINDOW_DAYS = 30;

/**
 * RF-21/RF-22: preguntas frecuentes al asistente de los últimos 30 días, para el docente de ese curso o para la
 * Dirección. Agregadas y anonimizadas: sin identificadores de estudiantes y solo las que hicieron 2 o más.
 */
export class FrequentQuestionsUseCase {
  constructor(private readonly d: { stats: QuestionStats; owners: CourseOwners; clock: Clock }) {}

  async forCourse(input: { userId: string; role: AuthRole; courseId: string }) {
    const teacher = await this.d.owners.teacherOf(input.courseId);
    // Un curso ajeno responde igual que uno inexistente.
    if (teacher === null || (input.role === 'teacher' && teacher !== input.userId)) {
      throw new DomainError('NOT_FOUND', 'El curso no está disponible');
    }
    return this.run(input.courseId);
  }

  forAll() {
    return this.run(undefined);
  }

  private async run(courseId: string | undefined) {
    const since = new Date(this.d.clock.now().getTime() - WINDOW_DAYS * 86_400_000);
    const items = await this.d.stats.frequent({
      ...(courseId ? { courseId } : {}),
      since,
      limit: 10,
    });
    return { windowDays: WINDOW_DAYS, items };
  }
}
