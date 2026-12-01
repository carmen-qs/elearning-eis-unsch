import { createHash } from 'node:crypto';
import { DomainError } from '../../domain/errors.js';
import { chunkCues, parseVtt } from '../../domain/transcript.js';
import type {
  AppLogger,
  CaptionsClient,
  ChunkRepository,
  Clock,
  EmbeddingProvider,
  LessonDirectory,
  StoredChunk,
} from '../ports/index.js';

export interface IngestDeps {
  captions: CaptionsClient;
  lessons: LessonDirectory;
  chunks: ChunkRepository;
  embeddings: EmbeddingProvider;
  clock: Clock;
  logger: AppLogger;
}

export type IngestOutcome = 'ingested' | 'unchanged' | 'pending' | 'empty' | 'unknown_video';

const BATCH = 16;

/**
 * RF-16 (ingesta): subtítulos → fragmentos de ~60 s → embeddings → pgvector. Idempotente por hash del
 * VTT: reingerir el mismo texto no cambia nada; uno distinto reemplaza los fragmentos de la clase.
 */
export class IngestTranscriptUseCase {
  constructor(private readonly d: IngestDeps) {}

  async executeByVideo(videoUid: string): Promise<IngestOutcome> {
    const lesson = await this.d.lessons.byVideo(videoUid);
    if (!lesson) {
      this.d.logger.warn(
        { videoUid },
        'ingesta omitida: el video no pertenece a una clase publicada',
      );
      return 'unknown_video';
    }
    return this.execute({ ...lesson, videoUid });
  }

  async execute(input: {
    lessonId: string;
    courseId: string;
    videoUid: string;
  }): Promise<IngestOutcome> {
    const vtt = await this.d.captions.fetchVtt(input.videoUid);
    if (vtt === null) return 'pending';
    const sourceHash = createHash('sha256').update(vtt).digest('hex');
    const existing = await this.d.chunks.transcriptOf(input.lessonId);
    // `unchanged` solo si no cambió el texto, el curso NI el modelo de embeddings (spec 012, FR-007).
    if (
      existing?.sourceHash === sourceHash &&
      existing.courseId === input.courseId &&
      existing.embeddingModel === this.d.embeddings.modelId
    )
      return 'unchanged';

    const chunks = chunkCues(parseVtt(vtt));
    if (chunks.length === 0) return 'empty';
    const stored: StoredChunk[] = [];
    for (let i = 0; i < chunks.length; i += BATCH) {
      const slice = chunks.slice(i, i + BATCH);
      const vectors = await this.d.embeddings.embedPassages(slice.map((c) => c.text));
      if (vectors.length !== slice.length)
        throw new DomainError(
          'INGEST_FAILED',
          'El proveedor de embeddings devolvió una cantidad inesperada de vectores',
        );
      slice.forEach((c, j) => stored.push({ ...c, embedding: vectors[j] as number[] }));
    }
    await this.d.chunks.replaceLesson({
      lessonId: input.lessonId,
      courseId: input.courseId,
      sourceHash,
      embeddingModel: this.d.embeddings.modelId,
      chunks: stored,
      at: this.d.clock.now(),
    });
    return 'ingested';
  }
}
