import type { CatalogPrismaClient, Clients } from './client.js';
import type { ReadExecutor } from './read-executor.js';
import {
  draftContentFromJson,
  type DraftContentJson,
} from '../../application/managed-course-view.js';

export interface CourseOutline {
  courseId: string;
  /** Spec 015: `published` salvo que se pidan los no publicados. */
  status: 'draft' | 'in_review' | 'published' | 'rejected' | 'coming_soon';
  slug: string;
  title: string;
  teacherId: string;
  teacherName: string;
  minProgressPct: number | null;
  lessons: Array<{
    id: string;
    durationSeconds: number;
    position: number;
    videoUid: string | null;
    /** Spec 015: hay un video subido que aún se valida. */
    videoPending: boolean;
  }>;
}

/** Temario interno para otros servicios (progreso) y asignación del video de una clase. */
export class PrismaLessonVideoStore {
  constructor(
    private readonly db: Clients<CatalogPrismaClient>,
    private readonly reads: ReadExecutor<CatalogPrismaClient>,
  ) {}

  /** Una sola sentencia: la clase debe ser del curso y el curso del docente (404 si no). */
  async setVideo(
    teacherId: string,
    courseId: string,
    lessonId: string,
    uid: string | null,
  ): Promise<boolean> {
    const n = await this.db.write.$executeRaw`
      UPDATE catalog.lessons l SET stream_video_uid = ${uid}
        FROM catalog.courses c
       WHERE l.id = ${lessonId}::uuid AND l.course_id = c.id
         AND c.id = ${courseId}::uuid AND c.teacher_id = ${teacherId}::uuid`;
    return n === 1;
  }

  /**
   * Spec 017 (R-05): cursos de un docente, opcionalmente filtrados por estado. Lee del primario: auth lo consulta
   * justo antes de quitar el rol y no puede ver una réplica atrasada.
   */
  async coursesOfTeacher(
    teacherId: string,
    statuses: readonly string[] | undefined,
  ): Promise<Array<{ id: string; title: string; status: string }>> {
    const rows = await this.db.write.$queryRaw<
      Array<{ id: string; title: string; status: string }>
    >`
      SELECT id, title, status::text AS status FROM catalog.courses
       WHERE teacher_id = ${teacherId}::uuid
         AND (${statuses ?? null}::text[] IS NULL OR status::text = ANY(${statuses ?? null}::text[]))
       ORDER BY updated_at DESC, id`;
    return rows;
  }

  /** Clase y curso de un video de Stream (solo cursos publicados); `null` si no existe. */
  lessonByVideo(uid: string): Promise<{ lessonId: string; courseId: string } | null> {
    return this.reads.run(async (db) => {
      const rows = await db.$queryRaw<Array<{ lesson_id: string; course_id: string }>>`
        SELECT l.id AS lesson_id, l.course_id FROM catalog.lessons l
          JOIN catalog.courses c ON c.id = l.course_id
         WHERE l.stream_video_uid = ${uid} AND c.status = 'published'
         LIMIT 1`;
      const r = rows[0];
      return r ? { lessonId: r.lesson_id, courseId: r.course_id } : null;
    });
  }

  /**
   * Spec 017 (R-09): con `draft`, el temario del borrador del curso (o lo vivo si no hay), con los videos `staged`.
   * Solo para el docente dueño y la Dirección; lee del primario (lo recién editado debe verse).
   */
  async draftOutline(courseId: string): Promise<CourseOutline | null> {
    const db = this.db.write;
    const rows = await db.$queryRaw<
      Array<{
        id: string;
        slug: string;
        teacher_id: string;
        teacher_name: string;
        min_progress_pct: number | null;
        status: CourseOutline['status'];
        content: unknown;
      }>
    >`SELECT c.id, c.slug, c.teacher_id, c.teacher_name, c.min_progress_pct, c.status::text AS status,
             d.content
        FROM catalog.courses c JOIN catalog.course_drafts d ON d.course_id = c.id
       WHERE c.id = ${courseId}::uuid`;
    const c = rows[0];
    if (!c) return this.outline(courseId, { includeUnpublished: true, primary: true });
    const content = draftContentFromJson(c.content as DraftContentJson);
    const lessons = content.sections.flatMap((s) => s.lessons);
    const pending = new Set(
      (
        await db.$queryRaw<Array<{ lesson_id: string }>>`
          SELECT DISTINCT lesson_id FROM catalog.lesson_videos
           WHERE course_id = ${courseId}::uuid AND status = 'processing'`
      ).map((r) => r.lesson_id),
    );
    return {
      courseId: c.id,
      status: c.status,
      slug: c.slug,
      title: content.title,
      teacherId: c.teacher_id,
      teacherName: c.teacher_name,
      minProgressPct: content.terms.minProgressPct ?? c.min_progress_pct,
      lessons: lessons.map((l, i) => ({
        id: l.id,
        durationSeconds: l.durationSeconds,
        position: i + 1,
        videoUid: l.videoId,
        videoPending: pending.has(l.id),
      })),
    };
  }

  /** Temario de un curso **publicado** en orden de reproducción; `null` si no existe o no está publicado. */
  outline(
    courseId: string,
    opts: { includeUnpublished?: boolean; primary?: boolean } = {},
  ): Promise<CourseOutline | null> {
    const any = opts.includeUnpublished === true;
    const run = <T>(fn: (db: CatalogPrismaClient) => Promise<T>): Promise<T> =>
      opts.primary ? fn(this.db.write as CatalogPrismaClient) : this.reads.run(fn);
    return run(async (db) => {
      const course = await db.$queryRaw<
        Array<{
          id: string;
          slug: string;
          title: string;
          teacher_id: string;
          teacher_name: string;
          min_progress_pct: number | null;
          status: CourseOutline['status'];
        }>
      >`SELECT id, slug, title, teacher_id, teacher_name, min_progress_pct, status::text AS status
          FROM catalog.courses
         WHERE id = ${courseId}::uuid AND (${any} OR status = 'published')`;
      const c = course[0];
      if (!c) return null;
      const lessons = await db.$queryRaw<
        Array<{
          id: string;
          duration_seconds: number;
          position: number;
          uid: string | null;
          pending: boolean;
        }>
      >`SELECT l.id, l.duration_seconds, ROW_NUMBER() OVER (ORDER BY s.position, l.position)::int AS position,
               l.stream_video_uid AS uid,
               EXISTS (SELECT 1 FROM catalog.lesson_videos v
                        WHERE v.lesson_id = l.id AND v.status = 'processing') AS pending
          FROM catalog.lessons l JOIN catalog.sections s ON s.id = l.section_id
         WHERE l.course_id = ${courseId}::uuid
         ORDER BY s.position, l.position`;
      return {
        courseId: c.id,
        status: c.status,
        slug: c.slug,
        title: c.title,
        teacherId: c.teacher_id,
        teacherName: c.teacher_name,
        minProgressPct: c.min_progress_pct,
        lessons: lessons.map((l) => ({
          id: l.id,
          durationSeconds: l.duration_seconds,
          position: l.position,
          videoUid: l.uid,
          videoPending: l.pending,
        })),
      };
    });
  }
}
