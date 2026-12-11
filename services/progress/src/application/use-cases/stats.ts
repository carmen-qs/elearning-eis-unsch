import { DomainError } from '../../domain/errors.js';
import type { AuthRole } from '@eis/shared';
import type { Clock, OutlineSource, StatsReader } from '../ports/index.js';
import { loadOutline } from '../shared.js';

export interface StatsDeps {
  stats: StatsReader;
  outlines: OutlineSource;
  clock: Clock;
}

/** RF-22: avance agregado de los estudiantes de un curso, para su docente (o la Dirección). Sin datos personales. */
export class TeacherCourseStatsUseCase {
  constructor(private readonly d: StatsDeps) {}

  async execute(input: { userId: string; role: AuthRole; courseId: string }) {
    // Spec 017 (US3, R-06): el docente lee el temario fresco; tras una transferencia, el anterior pierde el acceso
    // en segundos y no al vencer la caché.
    const outline = await loadOutline(
      this.d.outlines,
      input.courseId,
      input.role === 'teacher' ? { fresh: true } : {},
    );
    // Un curso ajeno responde igual que uno inexistente (no se revela que existe).
    if (input.role === 'teacher' && outline.teacherId !== input.userId) {
      throw new DomainError('NOT_FOUND', 'El curso no está disponible');
    }
    const s = await this.d.stats.courseStats(
      input.courseId,
      outline.lessons.map((l) => l.id),
    );
    return {
      courseId: input.courseId,
      title: outline.title,
      totalLessons: outline.lessons.length,
      ...s,
      lessons: outline.lessons.map((l) => ({
        lessonId: l.id,
        position: l.position,
        completed: s.lessons.find((x) => x.lessonId === l.id)?.completed ?? 0,
        started: s.lessons.find((x) => x.lessonId === l.id)?.started ?? 0,
      })),
    };
  }
}

/** RF-21: cursos con más estudiantes activos en los últimos 30 días. */
export class TopCoursesUseCase {
  constructor(private readonly d: StatsDeps) {}

  async execute(limit = 10) {
    const since = new Date(this.d.clock.now().getTime() - 30 * 86_400_000);
    const top = await this.d.stats.topCourses(since, limit);
    const items = await Promise.all(
      top.map(async (t) => {
        const o = await loadOutline(this.d.outlines, t.courseId).catch(() => null);
        return {
          courseId: t.courseId,
          slug: o?.slug ?? null,
          title: o?.title ?? null,
          learners: t.learners,
          enrolled: t.enrolled,
        };
      }),
    );
    return { windowDays: 30, items };
  }
}
