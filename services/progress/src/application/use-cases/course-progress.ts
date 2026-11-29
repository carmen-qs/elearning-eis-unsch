import { meetsMinimum, progressPct } from '../../domain/progress.js';
import type { Clock, HeartbeatStore, OutlineSource, ProgressReader } from '../ports/index.js';
import { loadOutline } from '../shared.js';

export interface CourseProgressDeps {
  outlines: OutlineSource;
  reader: ProgressReader;
  heartbeats: HeartbeatStore;
  clock: Clock;
}

/** US3: estado de cada clase y avance del curso, incluyendo latidos aún sin volcar. */
export class CourseProgressUseCase {
  constructor(private readonly d: CourseProgressDeps) {}

  async execute(userId: string, courseId: string) {
    const outline = await loadOutline(this.d.outlines, courseId);
    const saved = new Map(
      (await this.d.reader.lessonProgress(userId, courseId)).map((p) => [p.lessonId, p]),
    );
    let live = new Map<string, { positionSeconds: number; completed: boolean }>();
    try {
      live = await this.d.heartbeats.overlay(
        userId,
        outline.lessons.map((l) => l.id),
      );
    } catch {
      // Sin Redis se responde con lo volcado a la base de datos.
    }
    const lessons = outline.lessons.map((l) => {
      const l1 = live.get(l.id);
      const l2 = saved.get(l.id);
      return {
        lessonId: l.id,
        position: l.position,
        durationSeconds: l.durationSeconds,
        positionSeconds: l1?.positionSeconds ?? l2?.positionSeconds ?? 0,
        completed: (l1?.completed ?? false) || (l2?.completed ?? false),
      };
    });
    const completedLessons = lessons.filter((l) => l.completed).length;
    const pct = progressPct(completedLessons, lessons.length);
    return {
      courseId,
      totalLessons: lessons.length,
      completedLessons,
      progressPct: pct,
      minProgressPct: outline.minProgressPct,
      courseCompleted: meetsMinimum(pct, outline.minProgressPct) && lessons.length > 0,
      lessons,
    };
  }
}
