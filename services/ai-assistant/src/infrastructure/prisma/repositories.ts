import type {
  ChatMessageInput,
  ChunkRepository,
  MessageRepository,
  RetrievedChunk,
  StoredChunk,
} from '../../application/ports/index.js';
import { EMBEDDING_DIMENSIONS } from '../ai/fake-embeddings.js';
import type { AiPrismaClient } from './client.js';

/** Literal de pgvector: `[0.1,0.2,…]`. Solo números finitos (sin inyección posible). */
export function toVectorLiteral(v: number[]): string {
  if (v.length !== EMBEDDING_DIMENSIONS || v.some((x) => !Number.isFinite(x))) {
    throw new Error(`El vector debe tener ${EMBEDDING_DIMENSIONS} números finitos`);
  }
  return `[${v.join(',')}]`;
}

export class PrismaChunkRepository implements ChunkRepository {
  constructor(private readonly db: AiPrismaClient) {}

  async transcriptOf(lessonId: string) {
    const r = await this.db.lessonTranscript.findUnique({ where: { lessonId } });
    return r
      ? { courseId: r.courseId, sourceHash: r.sourceHash, embeddingModel: r.embeddingModel }
      : null;
  }

  async replaceLesson(i: {
    lessonId: string;
    courseId: string;
    sourceHash: string;
    embeddingModel: string;
    chunks: StoredChunk[];
    at: Date;
  }) {
    await this.db.$transaction(
      async (tx) => {
        await tx.$executeRaw`DELETE FROM ai.transcript_chunks WHERE lesson_id = ${i.lessonId}::uuid`;
        for (const c of i.chunks) {
          await tx.$executeRaw`
            INSERT INTO ai.transcript_chunks (id, lesson_id, course_id, position, start_s, end_s, text, embedding)
            VALUES (gen_random_uuid(), ${i.lessonId}::uuid, ${i.courseId}::uuid, ${c.position}, ${c.startSeconds},
                    ${c.endSeconds}, ${c.text}, ${toVectorLiteral(c.embedding)}::vector)`;
        }
        await tx.$executeRaw`
          INSERT INTO ai.lesson_transcripts (lesson_id, course_id, source_hash, chunk_count, ingested_at, embedding_model)
          VALUES (${i.lessonId}::uuid, ${i.courseId}::uuid, ${i.sourceHash}, ${i.chunks.length}, ${i.at}::timestamptz,
                  ${i.embeddingModel})
          ON CONFLICT (lesson_id) DO UPDATE
            SET course_id = EXCLUDED.course_id, source_hash = EXCLUDED.source_hash,
                chunk_count = EXCLUDED.chunk_count, ingested_at = EXCLUDED.ingested_at,
                embedding_model = EXCLUDED.embedding_model`;
      },
      { timeout: 60_000, maxWait: 10_000 },
    );
  }

  async removeLesson(lessonId: string) {
    await this.db.$transaction([
      this.db.$executeRaw`DELETE FROM ai.transcript_chunks WHERE lesson_id = ${lessonId}::uuid`,
      this.db.$executeRaw`DELETE FROM ai.lesson_transcripts WHERE lesson_id = ${lessonId}::uuid`,
    ]);
  }

  /** Coseno (`<=>`); el filtro por clase va siempre en la consulta (FR-009: sin fugas entre clases). */
  async topK(lessonId: string, embedding: number[], k: number): Promise<RetrievedChunk[]> {
    const vec = toVectorLiteral(embedding);
    const rows = await this.db.$queryRaw<
      Array<{ id: string; start_s: number; end_s: number; text: string; distance: number }>
    >`
      SELECT id, start_s, end_s, text, (embedding <=> ${vec}::vector) AS distance
        FROM ai.transcript_chunks
       WHERE lesson_id = ${lessonId}::uuid
       ORDER BY embedding <=> ${vec}::vector
       LIMIT ${k}`;
    return rows.map((r) => ({
      id: r.id,
      startSeconds: r.start_s,
      endSeconds: r.end_s,
      text: r.text,
      similarity: 1 - Number(r.distance),
    }));
  }
}

export class PrismaMessageRepository implements MessageRepository {
  constructor(private readonly db: AiPrismaClient) {}
  async save(m: ChatMessageInput) {
    await this.db.chatMessage.create({ data: { ...m } });
  }
}

/** Lectura de la proyección de inscripciones (misma forma que progress). */
export class PrismaEnrollmentReader {
  constructor(private readonly db: AiPrismaClient) {}
  async enrollmentExpiry(userId: string, courseId: string) {
    const e = await this.db.enrollment.findUnique({
      where: { userId_courseId: { userId, courseId } },
    });
    return { exists: e !== null, expiresAt: e?.expiresAt ?? null };
  }
}
