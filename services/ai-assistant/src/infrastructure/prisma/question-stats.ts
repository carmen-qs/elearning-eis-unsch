import type { FrequentQuestion, QuestionStats } from '../../application/ports/index.js';
import type { AiPrismaClient } from './client.js';

export class PrismaQuestionStats implements QuestionStats {
  constructor(private readonly db: AiPrismaClient) {}

  async frequent(i: {
    courseId?: string;
    since: Date;
    limit: number;
  }): Promise<FrequentQuestion[]> {
    const rows = await this.db.$queryRaw<
      Array<{ lesson_id: string; question: string; n: bigint; students: bigint }>
    >`
      SELECT lesson_id, q AS question, count(*) AS n, count(DISTINCT user_id) AS students
        FROM (SELECT lesson_id, user_id, left(lower(regexp_replace(btrim(question), '\\s+', ' ', 'g')), 200) AS q
                FROM ai.chat_messages
               WHERE created_at >= ${i.since}::timestamptz
                 AND (${i.courseId ?? null}::uuid IS NULL OR course_id = ${i.courseId ?? null}::uuid)) m
       GROUP BY lesson_id, q
      HAVING count(DISTINCT user_id) >= 2
       ORDER BY n DESC, lesson_id, q LIMIT ${i.limit}`;
    return rows.map((r) => ({
      lessonId: r.lesson_id,
      question: r.question,
      count: Number(r.n),
      students: Number(r.students),
    }));
  }
}
