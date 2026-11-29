import { Prisma } from './generated/client.js';
import type {
  DirtyEntry,
  DomainEvent,
  LessonProgressRow,
  ProgressReader,
  Tx,
  UnitOfWork,
} from '../../application/ports/index.js';
import type { ProgressPrismaClient } from './client.js';

type Client = Prisma.TransactionClient;

function txOf(c: Client): Tx {
  return {
    async upsertProgress(rows: DirtyEntry[], now: Date) {
      if (rows.length === 0) return;
      await c.$executeRaw`
        INSERT INTO progress.lesson_progress (user_id, lesson_id, course_id, position_s, completed, updated_at)
        SELECT * FROM unnest(
          ${rows.map((r) => r.userId)}::uuid[], ${rows.map((r) => r.lessonId)}::uuid[],
          ${rows.map((r) => r.courseId)}::uuid[], ${rows.map((r) => r.positionSeconds)}::int[],
          ${rows.map((r) => r.completed)}::boolean[], ${rows.map(() => now)}::timestamptz[])
        ON CONFLICT (user_id, lesson_id) DO UPDATE
          SET position_s = EXCLUDED.position_s,
              completed = progress.lesson_progress.completed OR EXCLUDED.completed,
              course_id = EXCLUDED.course_id,
              updated_at = EXCLUDED.updated_at`;
    },
    async appendEvents(rows: DirtyEntry[], now: Date) {
      if (rows.length === 0) return;
      await c.$executeRaw`
        INSERT INTO progress.progress_events (user_id, lesson_id, position_s, created_at)
        SELECT * FROM unnest(${rows.map((r) => r.userId)}::uuid[], ${rows.map((r) => r.lessonId)}::uuid[],
                             ${rows.map((r) => r.positionSeconds)}::int[], ${rows.map(() => now)}::timestamptz[])`;
    },
    async completedCount(userId, courseId, lessonIds) {
      const r = await c.$queryRaw<Array<{ n: number }>>`
        SELECT count(*)::int AS n FROM progress.lesson_progress
         WHERE user_id = ${userId}::uuid AND course_id = ${courseId}::uuid AND completed
           AND lesson_id = ANY(${lessonIds}::uuid[])`;
      return r[0]?.n ?? 0;
    },
    async markCourseCompleted(userId, courseId, now) {
      const n = await c.$executeRaw`
        INSERT INTO progress.course_completions (user_id, course_id, completed_at)
        VALUES (${userId}::uuid, ${courseId}::uuid, ${now}::timestamptz) ON CONFLICT DO NOTHING`;
      return n === 1;
    },
    outbox: {
      async add(events: DomainEvent[]) {
        if (events.length === 0) return;
        await c.outbox.createMany({
          data: events.map((e) => ({
            kind: 'event',
            payload: e as unknown as Prisma.InputJsonValue,
          })),
        });
      },
    },
  };
}

export class PrismaUnitOfWork implements UnitOfWork {
  constructor(private readonly db: ProgressPrismaClient) {}
  run<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.$transaction(async (ptx) => fn(txOf(ptx)), { timeout: 30_000, maxWait: 10_000 });
  }
}

export class PrismaProgressReader implements ProgressReader {
  constructor(private readonly db: ProgressPrismaClient) {}

  async lessonProgress(userId: string, courseId: string): Promise<LessonProgressRow[]> {
    const rows = await this.db.lessonProgress.findMany({ where: { userId, courseId } });
    return rows.map((r) => ({
      lessonId: r.lessonId,
      positionSeconds: r.positionS,
      completed: r.completed,
    }));
  }

  async enrollmentExpiry(userId: string, courseId: string) {
    const e = await this.db.enrollment.findUnique({
      where: { userId_courseId: { userId, courseId } },
    });
    return { exists: e !== null, expiresAt: e?.expiresAt ?? null };
  }
}
