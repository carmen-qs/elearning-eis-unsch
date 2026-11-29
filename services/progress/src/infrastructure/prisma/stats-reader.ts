import type { CourseStats, StatsReader, TopCourse } from '../../application/ports/index.js';
import type { ProgressPrismaClient } from './client.js';

export class PrismaStatsReader implements StatsReader {
  constructor(private readonly db: ProgressPrismaClient) {}

  async courseStats(courseId: string, lessonIds: string[]): Promise<CourseStats> {
    const [enrolled, perUser, completedCourse, perLesson] = await Promise.all([
      this.db.$queryRaw<
        Array<{ n: bigint }>
      >`SELECT count(*) AS n FROM progress.enrollments WHERE course_id = ${courseId}::uuid`,
      this.db.$queryRaw<Array<{ done: number }>>`
        SELECT count(*) FILTER (WHERE completed)::int AS done FROM progress.lesson_progress
         WHERE course_id = ${courseId}::uuid AND lesson_id = ANY(${lessonIds}::uuid[]) GROUP BY user_id`,
      this.db.$queryRaw<
        Array<{ n: bigint }>
      >`SELECT count(*) AS n FROM progress.course_completions WHERE course_id = ${courseId}::uuid`,
      this.db.$queryRaw<Array<{ lesson_id: string; completed: bigint; started: bigint }>>`
        SELECT lesson_id, count(*) FILTER (WHERE completed) AS completed, count(*) FILTER (WHERE position_s > 0) AS started
          FROM progress.lesson_progress WHERE course_id = ${courseId}::uuid AND lesson_id = ANY(${lessonIds}::uuid[]) GROUP BY lesson_id`,
    ]);
    const total = lessonIds.length;
    const enrolledN = Number(enrolled[0]?.n ?? 0);
    // Los inscritos que no han empezado cuentan 0 en el promedio.
    const sumPct = perUser.reduce(
      (a, u) => a + (total > 0 ? Math.min(100, (u.done * 100) / total) : 0),
      0,
    );
    return {
      enrolled: enrolledN,
      learners: perUser.length,
      completedCourse: Number(completedCourse[0]?.n ?? 0),
      averageProgressPct:
        enrolledN > 0 ? Math.round(sumPct / Math.max(enrolledN, perUser.length)) : 0,
      lessons: perLesson.map((l) => ({
        lessonId: l.lesson_id,
        completed: Number(l.completed),
        started: Number(l.started),
      })),
    };
  }

  async topCourses(since: Date, limit: number): Promise<TopCourse[]> {
    const rows = await this.db.$queryRaw<
      Array<{ course_id: string; learners: bigint; enrolled: bigint }>
    >`
      SELECT p.course_id, p.learners, COALESCE(e.enrolled, 0) AS enrolled
        FROM (SELECT course_id, count(DISTINCT user_id) AS learners FROM progress.lesson_progress
               WHERE updated_at >= ${since}::timestamptz GROUP BY course_id) p
        LEFT JOIN (SELECT course_id, count(*) AS enrolled FROM progress.enrollments GROUP BY course_id) e USING (course_id)
       ORDER BY p.learners DESC, p.course_id LIMIT ${limit}`;
    return rows.map((r) => ({
      courseId: r.course_id,
      learners: Number(r.learners),
      enrolled: Number(r.enrolled),
    }));
  }
}
