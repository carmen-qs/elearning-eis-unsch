import { clampPosition, isCompleted } from '../../domain/progress.js';
import type { AccessStore, Clock, HeartbeatStore, OutlineSource } from '../ports/index.js';
import { findLesson, loadEnrolledOutline, requireAccess, unavailable } from '../shared.js';

export interface HeartbeatDeps {
  access: AccessStore;
  outlines: OutlineSource;
  heartbeats: HeartbeatStore;
  clock: Clock;
}

/** US2: guarda la posición solo en Redis (sin tocar PostgreSQL). */
export class HeartbeatUseCase {
  constructor(private readonly d: HeartbeatDeps) {}

  async execute(input: {
    userId: string;
    courseId: string;
    lessonId: string;
    positionSeconds: number;
  }) {
    await requireAccess(this.d.access, this.d.clock, input.userId, input.courseId);
    const outline = await loadEnrolledOutline(this.d.outlines, input.courseId);
    const lesson = findLesson(outline, input.lessonId);
    const position = clampPosition(input.positionSeconds, lesson.durationSeconds);
    const completed = isCompleted(position, lesson.durationSeconds);
    try {
      return await this.d.heartbeats.record(
        {
          userId: input.userId,
          courseId: input.courseId,
          lessonId: lesson.id,
          positionSeconds: position,
          completed,
        },
        this.d.clock.now(),
      );
    } catch {
      throw unavailable();
    }
  }
}
