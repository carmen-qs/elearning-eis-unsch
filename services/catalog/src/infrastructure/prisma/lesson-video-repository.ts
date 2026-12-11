import type {
  CourseVideoRow,
  LessonRef,
  LessonVideoRecord,
  LessonVideoRepository,
  NewUpload,
  ReadyResult,
} from '../../application/ports/lesson-video-repository.js';
import type { LessonVideoStatus, VideoContentType } from '../../domain/lesson-video.js';
import type { CatalogPrismaClient, Clients } from './client.js';
import {
  draftContentFromJson,
  draftContentToJson,
  type DraftContentJson,
} from '../../application/managed-course-view.js';
import { isLive, type CourseStatus } from '../../domain/course.js';
import { setDraftLessonVideo, type CourseDraftContent } from '../../domain/course-draft.js';

type DbTx = Parameters<Parameters<CatalogPrismaClient['$transaction']>[0]>[0];

/** Spec 017: borrador del curso bloqueado en la transacción (`null` si no hay). */
async function lockDraft(tx: DbTx, courseId: string): Promise<CourseDraftContent | null> {
  const rows = await tx.$queryRaw<Array<{ content: unknown }>>`
    SELECT content FROM catalog.course_drafts WHERE course_id = ${courseId}::uuid FOR UPDATE`;
  return rows[0] ? draftContentFromJson(rows[0].content as DraftContentJson) : null;
}

async function saveDraftContent(tx: DbTx, courseId: string, content: CourseDraftContent) {
  await tx.$executeRaw`
    UPDATE catalog.course_drafts SET content = ${JSON.stringify(draftContentToJson(content))}::jsonb,
           updated_at = now()
     WHERE course_id = ${courseId}::uuid`;
}

async function liveVideoOf(tx: DbTx, lessonId: string): Promise<string | null> {
  const rows = await tx.$queryRaw<Array<{ uid: string | null }>>`
    SELECT stream_video_uid AS uid FROM catalog.lessons WHERE id = ${lessonId}::uuid`;
  return rows[0]?.uid ?? null;
}

interface Row {
  id: string;
  lesson_id: string;
  course_id: string;
  status: LessonVideoStatus;
  content_type: string;
  size_bytes: bigint;
  declared_duration_seconds: number;
  duration_seconds: string | number | null;
  multipart_upload_id: string | null;
  part_size_bytes: number | null;
  rejection_reason: string | null;
  upload_expires_at: Date;
  created_at: Date;
  ready_at: Date | null;
}

const COLUMNS = `id, lesson_id, course_id, status, content_type, size_bytes, declared_duration_seconds,
  duration_seconds, multipart_upload_id, part_size_bytes, rejection_reason, upload_expires_at, created_at, ready_at`;

const toRecord = (r: Row): LessonVideoRecord => ({
  id: r.id,
  lessonId: r.lesson_id,
  courseId: r.course_id,
  status: r.status,
  contentType: r.content_type as VideoContentType,
  sizeBytes: Number(r.size_bytes),
  declaredDurationSeconds: r.declared_duration_seconds,
  durationSeconds: r.duration_seconds === null ? null : Number(r.duration_seconds),
  multipartUploadId: r.multipart_upload_id,
  partSizeBytes: r.part_size_bytes,
  rejectionReason: r.rejection_reason,
  uploadExpiresAt: r.upload_expires_at,
  createdAt: r.created_at,
  readyAt: r.ready_at,
});

/** Espera creciente de un borrado que falló: 1, 2, 4 … min, con tope de 1 h. */
const DELETE_BACKOFF_SQL = `LEAST(power(2, attempts) * interval '1 minute', interval '1 hour')`;

/**
 * `catalog.lesson_videos` y su cola de borrado (spec 015). Todo va al primario: son escrituras o lecturas del
 * panel que deben ver lo recién escrito. Las transiciones se hacen con `UPDATE … WHERE status = …` (sin carreras).
 */
export class PrismaLessonVideoRepository implements LessonVideoRepository {
  constructor(private readonly db: Clients<CatalogPrismaClient>) {}

  private get w() {
    return this.db.write;
  }

  async findLesson(courseId: string, lessonId: string): Promise<LessonRef | null> {
    const rows = await this.w.$queryRaw<
      Array<{
        teacher_id: string;
        status: CourseStatus;
        in_live: boolean;
        uid: string | null;
        draft: unknown;
      }>
    >`SELECT c.teacher_id, c.status::text AS status, (l.id IS NOT NULL) AS in_live,
             l.stream_video_uid AS uid, d.content AS draft
        FROM catalog.courses c
        LEFT JOIN catalog.lessons l ON l.id = ${lessonId}::uuid AND l.course_id = c.id
        LEFT JOIN catalog.course_drafts d ON d.course_id = c.id
       WHERE c.id = ${courseId}::uuid`;
    const r = rows[0];
    if (!r) return null;
    const live = isLive(r.status);
    const ref = { lessonId, courseId, teacherId: r.teacher_id, courseLive: live };
    if (live && r.draft) {
      // Spec 017: con borrador, la clase (y su video) es la del borrador; puede no existir en lo publicado.
      const content = draftContentFromJson(r.draft as DraftContentJson);
      const l = content.sections.flatMap((s) => s.lessons).find((x) => x.id === lessonId);
      return l ? { ...ref, currentVideoId: l.videoId } : null;
    }
    return r.in_live ? { ...ref, currentVideoId: r.uid } : null;
  }

  removeDraftVideo(courseId: string, lessonId: string): Promise<boolean> {
    return this.w.$transaction(async (tx) => {
      const content = await lockDraft(tx, courseId);
      const r = content && setDraftLessonVideo(content, lessonId, null);
      if (!r) return false;
      const live = await liveVideoOf(tx, lessonId);
      // Un video que solo estaba en el borrador se borra (el trigger encola sus objetos).
      if (r.previousVideoId && r.previousVideoId !== live) {
        await tx.$executeRaw`DELETE FROM catalog.lesson_videos WHERE id = ${r.previousVideoId}`;
      }
      await saveDraftContent(tx, courseId, r.content);
      return true;
    });
  }

  async courseOwner(courseId: string): Promise<string | null> {
    const rows = await this.w.$queryRaw<Array<{ teacher_id: string }>>`
      SELECT teacher_id FROM catalog.courses WHERE id = ${courseId}::uuid`;
    return rows[0]?.teacher_id ?? null;
  }

  createUpload(u: NewUpload): Promise<'created' | 'processing'> {
    return this.w.$transaction(async (tx) => {
      // Serializa las subidas de la misma clase (el índice único parcial respalda la regla).
      await tx.$queryRaw`SELECT id FROM catalog.lessons WHERE id = ${u.lessonId}::uuid FOR UPDATE`;
      const busy = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM catalog.lesson_videos WHERE lesson_id = ${u.lessonId}::uuid AND status = 'processing'`;
      if (busy.length > 0) return 'processing';
      await tx.$queryRaw`
        WITH c AS (
          UPDATE catalog.lesson_videos SET status = 'cancelled'
           WHERE lesson_id = ${u.lessonId}::uuid AND status = 'uploading' RETURNING id),
        q AS (INSERT INTO catalog.video_deletions (video_id) SELECT id FROM c ON CONFLICT DO NOTHING)
        SELECT id FROM c`;
      await tx.$executeRaw`
        INSERT INTO catalog.lesson_videos (id, lesson_id, course_id, content_type, size_bytes,
          declared_duration_seconds, multipart_upload_id, part_size_bytes, upload_expires_at, created_by)
        VALUES (${u.id}, ${u.lessonId}::uuid, ${u.courseId}::uuid, ${u.contentType}, ${u.sizeBytes}::bigint,
          ${u.declaredDurationSeconds}, ${u.multipartUploadId}, ${u.partSizeBytes},
          ${u.uploadExpiresAt}::timestamptz, ${u.createdBy}::uuid)`;
      return 'created';
    });
  }

  async findUpload(lessonId: string, uploadId: string): Promise<LessonVideoRecord | null> {
    const rows = await this.w.$queryRawUnsafe<Row[]>(
      `SELECT ${COLUMNS} FROM catalog.lesson_videos WHERE id = $1 AND lesson_id = $2::uuid`,
      uploadId,
      lessonId,
    );
    return rows[0] ? toRecord(rows[0]) : null;
  }

  async leaveUploading(id: string, to: 'processing' | 'cancelled'): Promise<boolean> {
    if (to === 'processing') {
      const n = await this.w.$executeRaw`
        UPDATE catalog.lesson_videos SET status = 'processing', lease_until = NULL
         WHERE id = ${id} AND status = 'uploading'`;
      return n === 1;
    }
    const rows = await this.w.$queryRaw<Array<{ id: string }>>`
      WITH c AS (
        UPDATE catalog.lesson_videos SET status = 'cancelled'
         WHERE id = ${id} AND status = 'uploading' RETURNING id),
      q AS (INSERT INTO catalog.video_deletions (video_id) SELECT id FROM c ON CONFLICT DO NOTHING)
      SELECT id FROM c`;
    return rows.length === 1;
  }

  removeCurrent(lesson: LessonRef, requestId: string, now: Date): Promise<boolean> {
    return this.w.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ uid: string | null }>>`
        SELECT stream_video_uid AS uid FROM catalog.lessons WHERE id = ${lesson.lessonId}::uuid FOR UPDATE`;
      const videoId = rows[0]?.uid;
      if (!videoId) return false;
      await tx.$executeRaw`UPDATE catalog.lessons SET stream_video_uid = NULL WHERE id = ${lesson.lessonId}::uuid`;
      // Borrar la fila `ready` encola sus objetos (trigger); con la opción Stream no hay fila.
      await tx.$executeRaw`DELETE FROM catalog.lesson_videos WHERE id = ${videoId}`;
      const event = {
        type: 'lesson.video.removed',
        occurredAt: now.toISOString(),
        requestId,
        payload: { lessonId: lesson.lessonId, courseId: lesson.courseId, videoId },
      };
      await tx.$executeRaw`
        INSERT INTO catalog.outbox (kind, payload) VALUES ('event', ${JSON.stringify(event)}::jsonb)`;
      return true;
    });
  }

  async listCourse(courseId: string): Promise<CourseVideoRow[]> {
    const draft = await this.w.$queryRaw<Array<{ content: unknown }>>`
      SELECT d.content FROM catalog.course_drafts d JOIN catalog.courses c ON c.id = d.course_id
       WHERE d.course_id = ${courseId}::uuid AND c.status IN ('published', 'coming_soon')`;
    if (draft[0])
      return this.listDraft(courseId, draftContentFromJson(draft[0].content as DraftContentJson));
    const rows = await this.w.$queryRaw<
      Array<{
        lesson_id: string;
        uid: string | null;
        cur_duration: string | number | null;
        cur_ready_at: Date | null;
        pending_id: string | null;
        pending_status: 'uploading' | 'processing' | null;
        rej_reason: string | null;
        rej_at: Date | null;
      }>
    >`SELECT l.id AS lesson_id, l.stream_video_uid AS uid,
             cur.duration_seconds AS cur_duration, cur.ready_at AS cur_ready_at,
             p.id AS pending_id, p.status::text AS pending_status,
             rj.rejection_reason AS rej_reason, rj.created_at AS rej_at
        FROM catalog.lessons l
        JOIN catalog.sections s ON s.id = l.section_id
        LEFT JOIN catalog.lesson_videos cur ON cur.id = l.stream_video_uid
        LEFT JOIN catalog.lesson_videos p ON p.lesson_id = l.id AND p.status IN ('uploading', 'processing')
        LEFT JOIN LATERAL (
          SELECT rejection_reason, created_at FROM catalog.lesson_videos
           WHERE lesson_id = l.id AND status = 'rejected' AND created_at > COALESCE(cur.ready_at, '-infinity')
           ORDER BY created_at DESC LIMIT 1) rj ON TRUE
       WHERE l.course_id = ${courseId}::uuid
       ORDER BY s.position, l.position`;
    return rows.map((r) => ({
      lessonId: r.lesson_id,
      current: r.uid
        ? {
            videoId: r.uid,
            durationSeconds: r.cur_duration === null ? null : Number(r.cur_duration),
            readyAt: r.cur_ready_at,
          }
        : null,
      pending:
        r.pending_id && r.pending_status
          ? { uploadId: r.pending_id, status: r.pending_status }
          : null,
      lastRejection: r.rej_reason && r.rej_at ? { reason: r.rej_reason, at: r.rej_at } : null,
    }));
  }

  /** Spec 017: el panel de videos de un curso vivo muestra su borrador (clases y videos `staged`). */
  private async listDraft(
    courseId: string,
    content: CourseDraftContent,
  ): Promise<CourseVideoRow[]> {
    const videos = await this.w.$queryRaw<
      Array<{
        id: string;
        lesson_id: string;
        status: LessonVideoStatus;
        duration_seconds: string | number | null;
        ready_at: Date | null;
        rejection_reason: string | null;
        created_at: Date;
      }>
    >`SELECT id, lesson_id, status::text AS status, duration_seconds, ready_at, rejection_reason, created_at
        FROM catalog.lesson_videos WHERE course_id = ${courseId}::uuid ORDER BY created_at`;
    return content.sections.flatMap((s) =>
      s.lessons.map((l): CourseVideoRow => {
        const mine = videos.filter((v) => v.lesson_id === l.id);
        const cur = l.videoId ? mine.find((v) => v.id === l.videoId) : undefined;
        const pending = mine.find((v) => v.status === 'uploading' || v.status === 'processing');
        const rej = mine
          .filter((v) => v.status === 'rejected' && (!cur?.ready_at || v.created_at > cur.ready_at))
          .at(-1);
        return {
          lessonId: l.id,
          current: l.videoId
            ? {
                videoId: l.videoId,
                durationSeconds:
                  cur?.duration_seconds == null ? null : Number(cur.duration_seconds),
                readyAt: cur?.ready_at ?? null,
              }
            : null,
          pending: pending
            ? { uploadId: pending.id, status: pending.status as 'uploading' | 'processing' }
            : null,
          lastRejection: rej?.rejection_reason
            ? { reason: rej.rejection_reason, at: rej.created_at }
            : null,
        };
      }),
    );
  }

  async claimProcessing(now: Date, leaseMs: number): Promise<LessonVideoRecord | null> {
    const until = new Date(now.getTime() + leaseMs);
    const rows = await this.w.$queryRawUnsafe<Row[]>(
      `UPDATE catalog.lesson_videos SET lease_until = $2::timestamptz
        WHERE id = (SELECT id FROM catalog.lesson_videos
                     WHERE status = 'processing' AND (lease_until IS NULL OR lease_until < $1::timestamptz)
                     ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED)
       RETURNING ${COLUMNS}`,
      now,
      until,
    );
    return rows[0] ? toRecord(rows[0]) : null;
  }

  markReady(
    id: string,
    durationSeconds: number,
    now: Date,
    requestId: string,
  ): Promise<ReadyResult | null> {
    return this.w.$transaction(async (tx) => {
      const done = await tx.$queryRaw<Array<{ lesson_id: string; course_id: string }>>`
        UPDATE catalog.lesson_videos
           SET status = 'ready', duration_seconds = ${durationSeconds}, ready_at = ${now}::timestamptz,
               lease_until = NULL
         WHERE id = ${id} AND status = 'processing'
        RETURNING lesson_id, course_id`;
      const v = done[0];
      if (!v) return null;
      const st = await tx.$queryRaw<Array<{ status: CourseStatus }>>`
        SELECT status::text AS status FROM catalog.courses WHERE id = ${v.course_id}::uuid`;
      if (st[0] && isLive(st[0].status)) {
        // Spec 017 (R-08): en un curso vivo el video va al borrador; lo publicado no cambia hasta aprobar.
        await tx.$executeRaw`UPDATE catalog.lesson_videos SET staged = true WHERE id = ${id}`;
        const content = await lockDraft(tx, v.course_id);
        const r = content && setDraftLessonVideo(content, v.lesson_id, id, durationSeconds);
        if (!r) {
          // El borrador se descartó o ya no tiene la clase: el video no se usa (sus objetos se borran).
          await tx.$executeRaw`DELETE FROM catalog.lesson_videos WHERE id = ${id}`;
          return { lessonId: v.lesson_id, courseId: v.course_id, replacedVideoId: null };
        }
        const live = await liveVideoOf(tx, v.lesson_id);
        const replaced = r.previousVideoId && r.previousVideoId !== live ? r.previousVideoId : null;
        if (replaced)
          await tx.$executeRaw`DELETE FROM catalog.lesson_videos WHERE id = ${replaced}`;
        await saveDraftContent(tx, v.course_id, r.content);
        const staged = {
          type: 'lesson.video.staged',
          occurredAt: now.toISOString(),
          requestId,
          payload: { lessonId: v.lesson_id, courseId: v.course_id, videoId: id, durationSeconds },
        };
        await tx.$executeRaw`
          INSERT INTO catalog.outbox (kind, payload) VALUES ('event', ${JSON.stringify(staged)}::jsonb)`;
        return { lessonId: v.lesson_id, courseId: v.course_id, replacedVideoId: replaced };
      }
      const prev = await tx.$queryRaw<Array<{ uid: string | null }>>`
        SELECT stream_video_uid AS uid FROM catalog.lessons WHERE id = ${v.lesson_id}::uuid FOR UPDATE`;
      const replaced = prev[0]?.uid && prev[0].uid !== id ? prev[0].uid : null;
      const seconds = Math.max(1, Math.round(durationSeconds));
      await tx.$executeRaw`
        UPDATE catalog.lessons SET stream_video_uid = ${id}, duration_seconds = ${seconds}
         WHERE id = ${v.lesson_id}::uuid`;
      // El reemplazado (si era un video propio) se borra: el trigger encola sus objetos.
      if (replaced) await tx.$executeRaw`DELETE FROM catalog.lesson_videos WHERE id = ${replaced}`;
      const course = await tx.$queryRaw<
        Array<{ status: string; slug: string; category_slug: string }>
      >`
        UPDATE catalog.courses c
           SET duration_seconds = (SELECT COALESCE(SUM(duration_seconds), 0) FROM catalog.lessons
                                    WHERE course_id = c.id)
          FROM catalog.categories k
         WHERE c.id = ${v.course_id}::uuid AND k.id = c.category_id
        RETURNING c.status::text AS status, c.slug, k.slug AS category_slug`;
      const event = {
        type: 'lesson.video.ready',
        occurredAt: now.toISOString(),
        requestId,
        payload: {
          lessonId: v.lesson_id,
          courseId: v.course_id,
          videoId: id,
          durationSeconds,
          replacedVideoId: replaced,
        },
      };
      await tx.$executeRaw`
        INSERT INTO catalog.outbox (kind, payload) VALUES ('event', ${JSON.stringify(event)}::jsonb)`;
      const c = course[0];
      if (c?.status === 'published') {
        // La duración pública del curso cambió: se invalida su caché y la del listado.
        const cache = { list: true, slugs: [c.slug], categorySlug: c.category_slug, requestId };
        await tx.$executeRaw`
          INSERT INTO catalog.outbox (kind, payload) VALUES ('cache', ${JSON.stringify(cache)}::jsonb)`;
      }
      return { lessonId: v.lesson_id, courseId: v.course_id, replacedVideoId: replaced };
    });
  }

  async markRejected(id: string, reason: string): Promise<boolean> {
    const rows = await this.w.$queryRaw<Array<{ id: string }>>`
      WITH r AS (
        UPDATE catalog.lesson_videos SET status = 'rejected', rejection_reason = ${reason.slice(0, 200)},
               lease_until = NULL
         WHERE id = ${id} AND status = 'processing' RETURNING id),
      q AS (INSERT INTO catalog.video_deletions (video_id) SELECT id FROM r ON CONFLICT DO NOTHING)
      SELECT id FROM r`;
    return rows.length === 1;
  }

  async expireDue(now: Date): Promise<number> {
    const rows = await this.w.$queryRaw<Array<{ id: string }>>`
      WITH e AS (
        UPDATE catalog.lesson_videos SET status = 'expired'
         WHERE status = 'uploading' AND upload_expires_at < ${now}::timestamptz RETURNING id),
      q AS (INSERT INTO catalog.video_deletions (video_id) SELECT id FROM e ON CONFLICT DO NOTHING)
      SELECT id FROM e`;
    return rows.length;
  }

  async takeDeletions(limit: number): Promise<string[]> {
    // Se reserva cada fila 10 min (otra instancia no la toma mientras se borra).
    const rows = await this.w.$queryRaw<Array<{ video_id: string }>>`
      UPDATE catalog.video_deletions SET requested_at = now() + interval '10 minutes'
       WHERE video_id IN (SELECT video_id FROM catalog.video_deletions WHERE requested_at <= now()
                           ORDER BY requested_at LIMIT ${limit} FOR UPDATE SKIP LOCKED)
      RETURNING video_id`;
    return rows.map((r) => r.video_id);
  }

  async deletionDone(videoId: string): Promise<void> {
    await this.w.$executeRaw`DELETE FROM catalog.video_deletions WHERE video_id = ${videoId}`;
  }

  async deletionFailed(videoId: string): Promise<void> {
    await this.w.$executeRawUnsafe(
      `UPDATE catalog.video_deletions SET attempts = attempts + 1, requested_at = now() + ${DELETE_BACKOFF_SQL}
        WHERE video_id = $1`,
      videoId,
    );
  }

  async purgeTerminal(before: Date): Promise<number> {
    return this.w.$executeRaw`
      DELETE FROM catalog.lesson_videos
       WHERE status IN ('rejected', 'cancelled', 'expired') AND created_at < ${before}::timestamptz`;
  }

  /**
   * Spec 017 (T023): videos `staged` que ya no usa ningún borrador (la clase se quitó del borrador o este se
   * aprobó sin ellos) se borran tras `before`; el trigger encola sus objetos.
   */
  async purgeOrphanStaged(before: Date): Promise<number> {
    return this.w.$executeRaw`
      DELETE FROM catalog.lesson_videos v
       WHERE v.staged AND v.status = 'ready' AND v.ready_at < ${before}::timestamptz
         AND NOT EXISTS (SELECT 1 FROM catalog.lessons l WHERE l.stream_video_uid = v.id)
         AND NOT EXISTS (
           SELECT 1 FROM catalog.course_drafts d
            WHERE d.course_id = v.course_id
              AND jsonb_path_exists(d.content, '$.sections[*].lessons[*] ? (@.videoId == $id)',
                                    jsonb_build_object('id', v.id)))`;
  }
}
