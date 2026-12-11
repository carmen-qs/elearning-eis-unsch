import { meetsMinimum, progressPct } from '../../domain/progress.js';
import { DomainError } from '../../domain/errors.js';
import type {
  AccessStore,
  Clock,
  HeartbeatStore,
  OutlineSource,
  ProgressReader,
} from '../ports/index.js';
import { loadEnrolledOutline, loadOutline } from '../shared.js';

export interface CourseProgressDeps {
  /** Spec 017: con acceso, el avance de un curso retirado sigue visible. */
  access?: AccessStore;
  outlines: OutlineSource;
  reader: ProgressReader;
  heartbeats: HeartbeatStore;
  clock: Clock;
}

/** US3: estado de cada clase y avance del curso, incluyendo latidos aún sin volcar. */
export class CourseProgressUseCase {
  constructor(private readonly d: CourseProgressDeps) {}

  async execute(userId: string, courseId: string) {
    const outline = await loadOutline(this.d.outlines, courseId).catch(async (err: unknown) => {
      const access = this.d.access;
      if (!(err instanceof DomainError) || err.code !== 'NOT_FOUND' || !access) throw err;
      // El curso salió del catálogo: solo quien tiene acceso ve su avance (sin revelar el temario a nadie más).
      const ok = await access.has(userId, courseId, this.d.clock.now()).catch(() => false);
      if (!ok) throw err;
      return loadEnrolledOutline(this.d.outlines, courseId);
    });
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
