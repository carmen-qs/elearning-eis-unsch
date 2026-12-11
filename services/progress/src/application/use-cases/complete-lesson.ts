import { DomainError } from '../../domain/errors.js';
import type { AccessStore, Clock, HeartbeatStore, OutlineSource } from '../ports/index.js';
import { findLesson, loadEnrolledOutline, requireAccess, unavailable } from '../shared.js';

export interface CompleteLessonDeps {
  access: AccessStore;
  outlines: OutlineSource;
  heartbeats: HeartbeatStore;
  clock: Clock;
}

/**
 * Spec 015 (FR-027): el alumno marca vista una clase **sin video**. Se registra como un latido al final de la clase,
 * así el volcado periódico la guarda y emite los mismos eventos que al verla (incluido `course.completed`). Las clases
 * con video (o con uno en proceso) solo se completan viéndolas.
 */
export class CompleteLessonUseCase {
  constructor(private readonly d: CompleteLessonDeps) {}

  async execute(input: { userId: string; courseId: string; lessonId: string }): Promise<void> {
    await requireAccess(this.d.access, this.d.clock, input.userId, input.courseId);
    const outline = await loadEnrolledOutline(this.d.outlines, input.courseId);
    const lesson = findLesson(outline, input.lessonId);
    if (lesson.videoUid || lesson.videoPending) {
      throw new DomainError('LESSON_HAS_VIDEO', 'Esta clase tiene video: se completa al verla');
    }
    try {
      await this.d.heartbeats.record(
        {
          userId: input.userId,
          courseId: input.courseId,
          lessonId: lesson.id,
          positionSeconds: lesson.durationSeconds,
          completed: true,
        },
        this.d.clock.now(),
      );
    } catch {
      throw unavailable();
    }
  }
}
