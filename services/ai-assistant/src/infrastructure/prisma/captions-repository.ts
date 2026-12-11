import type {
  CaptionsJob,
  CaptionsRepository,
  CaptionsStatus,
  CaptionsStatusView,
} from '../../application/ports/index.js';
import type { AiPrismaClient } from './client.js';

/** `ai.lesson_captions` (spec 015, data-model §3.1). SQL directo: reclamo con `FOR UPDATE SKIP LOCKED`. */
export class PrismaCaptionsRepository implements CaptionsRepository {
  constructor(private readonly db: AiPrismaClient) {}

  async upsertForVideo(i: {
    lessonId: string;
    courseId: string;
    videoId: string;
    durationSeconds: number;
    now: Date;
  }) {
    const rows = await this.db.$queryRaw<Array<{ inserted: boolean; changed: boolean }>>`
      INSERT INTO ai.lesson_captions (lesson_id, course_id, video_id, status, attempts, next_attempt_at,
                                      duration_seconds, updated_at)
      VALUES (${i.lessonId}::uuid, ${i.courseId}::uuid, ${i.videoId}, 'pending', 0, ${i.now}::timestamptz,
              ${i.durationSeconds}, ${i.now}::timestamptz)
      ON CONFLICT (lesson_id) DO UPDATE
        SET course_id = EXCLUDED.course_id, video_id = EXCLUDED.video_id, status = 'pending', attempts = 0,
            next_attempt_at = EXCLUDED.next_attempt_at, lease_until = NULL, last_error = NULL,
            duration_seconds = EXCLUDED.duration_seconds, updated_at = EXCLUDED.updated_at
        WHERE ai.lesson_captions.video_id <> EXCLUDED.video_id
      RETURNING (xmax = 0) AS inserted, true AS changed`;
    const r = rows[0];
    if (!r) return 'unchanged' as const;
    return r.inserted ? ('created' as const) : ('reset' as const);
  }

  async removeLesson(lessonId: string) {
    const rows = await this.db.$queryRaw<Array<{ video_id: string }>>`
      DELETE FROM ai.lesson_captions WHERE lesson_id = ${lessonId}::uuid RETURNING video_id`;
    return rows[0]?.video_id.trim() ?? null;
  }

  async claimNext(now: Date, leaseMs: number): Promise<CaptionsJob | null> {
    const until = new Date(now.getTime() + leaseMs);
    const rows = await this.db.$queryRaw<
      Array<{
        lesson_id: string;
        course_id: string;
        video_id: string;
        duration_seconds: unknown;
        attempts: number;
      }>
    >`
      UPDATE ai.lesson_captions SET status = 'running', lease_until = ${until}::timestamptz,
                                    updated_at = ${now}::timestamptz
       WHERE lesson_id = (
         SELECT lesson_id FROM ai.lesson_captions
          WHERE (status = 'pending' AND next_attempt_at <= ${now}::timestamptz)
             OR (status = 'running' AND lease_until <= ${now}::timestamptz)
          ORDER BY next_attempt_at
          LIMIT 1
          FOR UPDATE SKIP LOCKED)
      RETURNING lesson_id, course_id, video_id, duration_seconds, attempts`;
    const r = rows[0];
    if (r) {
      return {
        lessonId: r.lesson_id,
        courseId: r.course_id,
        videoId: r.video_id.trim(),
        durationSeconds: Number(r.duration_seconds),
        attempts: r.attempts,
      };
    }
    // Spec 017: luego los videos de borradores (la Dirección los revisa con subtítulos).
    const staged = await this.db.$queryRaw<
      Array<{
        lesson_id: string;
        course_id: string;
        video_id: string;
        duration_seconds: unknown;
        attempts: number;
      }>
    >`
      UPDATE ai.staged_captions SET status = 'running', lease_until = ${until}::timestamptz,
                                    updated_at = ${now}::timestamptz
       WHERE video_id = (
         SELECT video_id FROM ai.staged_captions
          WHERE (status = 'pending' AND next_attempt_at <= ${now}::timestamptz)
             OR (status = 'running' AND lease_until <= ${now}::timestamptz)
          ORDER BY next_attempt_at
          LIMIT 1
          FOR UPDATE SKIP LOCKED)
      RETURNING lesson_id, course_id, video_id, duration_seconds, attempts`;
    const st = staged[0];
    return st
      ? {
          lessonId: st.lesson_id,
          courseId: st.course_id,
          videoId: st.video_id.trim(),
          durationSeconds: Number(st.duration_seconds),
          attempts: st.attempts,
          staged: true,
        }
      : null;
  }

  async upsertStaged(i: {
    lessonId: string;
    courseId: string;
    videoId: string;
    durationSeconds: number;
    now: Date;
  }) {
    const n = await this.db.$executeRaw`
      INSERT INTO ai.staged_captions (video_id, lesson_id, course_id, status, attempts, next_attempt_at,
                                      duration_seconds, updated_at)
      VALUES (${i.videoId}, ${i.lessonId}::uuid, ${i.courseId}::uuid, 'pending', 0, ${i.now}::timestamptz,
              ${i.durationSeconds}, ${i.now}::timestamptz)
      ON CONFLICT (video_id) DO NOTHING`;
    return n === 1 ? ('created' as const) : ('unchanged' as const);
  }

  async removeStaged(videoId: string) {
    await this.db.$executeRaw`DELETE FROM ai.staged_captions WHERE video_id = ${videoId}`;
  }

  async renewLease(lessonId: string, videoId: string, until: Date) {
    const n = await this.db.$executeRaw`
      UPDATE ai.lesson_captions SET lease_until = ${until}::timestamptz
       WHERE lesson_id = ${lessonId}::uuid AND video_id = ${videoId} AND status = 'running'`;
    const m = await this.db.$executeRaw`
      UPDATE ai.staged_captions SET lease_until = ${until}::timestamptz
       WHERE lesson_id = ${lessonId}::uuid AND video_id = ${videoId} AND status = 'running'`;
    return n + m >= 1;
  }

  async isCurrent(lessonId: string, videoId: string) {
    const rows = await this.db.$queryRaw<Array<{ ok: boolean }>>`
      SELECT true AS ok FROM ai.lesson_captions
       WHERE lesson_id = ${lessonId}::uuid AND video_id = ${videoId} AND status = 'running'
      UNION ALL
      SELECT true AS ok FROM ai.staged_captions
       WHERE lesson_id = ${lessonId}::uuid AND video_id = ${videoId} AND status = 'running'`;
    return rows.length >= 1;
  }

  async markReady(lessonId: string, videoId: string, now: Date) {
    const n = await this.db.$executeRaw`
      UPDATE ai.lesson_captions SET status = 'ready', lease_until = NULL, last_error = NULL,
                                    updated_at = ${now}::timestamptz
       WHERE lesson_id = ${lessonId}::uuid AND video_id = ${videoId}`;
    const m = await this.db.$executeRaw`
      UPDATE ai.staged_captions SET status = 'ready', lease_until = NULL, last_error = NULL,
                                    updated_at = ${now}::timestamptz
       WHERE lesson_id = ${lessonId}::uuid AND video_id = ${videoId}`;
    return n + m >= 1;
  }

  async reschedule(
    lessonId: string,
    videoId: string,
    s: {
      status: 'pending' | 'failed';
      attempts: number;
      nextAttemptAt: Date;
      lastError: string | null;
    },
    now: Date,
  ) {
    await this.db.$executeRaw`
      UPDATE ai.lesson_captions
         SET status = ${s.status}::ai."CaptionsStatus", attempts = ${s.attempts},
             next_attempt_at = ${s.nextAttemptAt}::timestamptz, last_error = ${s.lastError},
             lease_until = NULL, updated_at = ${now}::timestamptz
       WHERE lesson_id = ${lessonId}::uuid AND video_id = ${videoId}`;
    await this.db.$executeRaw`
      UPDATE ai.staged_captions
         SET status = ${s.status}::ai."CaptionsStatus", attempts = ${s.attempts},
             next_attempt_at = ${s.nextAttemptAt}::timestamptz, last_error = ${s.lastError},
             lease_until = NULL, updated_at = ${now}::timestamptz
       WHERE lesson_id = ${lessonId}::uuid AND video_id = ${videoId}`;
  }

  async listCourse(courseId: string): Promise<CaptionsStatusView[]> {
    const rows = await this.db.$queryRaw<
      Array<{
        lesson_id: string;
        status: CaptionsStatus;
        attempts: number;
        next_attempt_at: Date;
        last_error: string | null;
      }>
    >`
      SELECT lesson_id, status::text AS status, attempts, next_attempt_at, last_error
        FROM ai.lesson_captions WHERE course_id = ${courseId}::uuid ORDER BY lesson_id`;
    return rows.map((r) => ({
      lessonId: r.lesson_id,
      status: r.status,
      attempts: r.attempts,
      nextAttemptAt: r.status === 'pending' ? r.next_attempt_at : null,
      lastError: r.last_error,
    }));
  }

  async retry(courseId: string, lessonId: string, now: Date) {
    const rows = await this.db.$queryRaw<Array<{ status: string; updated: boolean }>>`
      WITH cur AS (
        SELECT status FROM ai.lesson_captions
         WHERE lesson_id = ${lessonId}::uuid AND course_id = ${courseId}::uuid FOR UPDATE),
      upd AS (
        UPDATE ai.lesson_captions SET status = 'pending', attempts = 0, next_attempt_at = ${now}::timestamptz,
                                      last_error = NULL, updated_at = ${now}::timestamptz
         WHERE lesson_id = ${lessonId}::uuid AND course_id = ${courseId}::uuid AND status = 'failed'
        RETURNING 1)
      SELECT cur.status::text AS status, EXISTS (SELECT 1 FROM upd) AS updated FROM cur`;
    const r = rows[0];
    if (!r) return 'not_found' as const;
    return r.updated ? ('ok' as const) : ('not_failed' as const);
  }
}
