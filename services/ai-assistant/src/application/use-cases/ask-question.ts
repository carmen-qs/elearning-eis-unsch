import { createHash, randomUUID } from 'node:crypto';
import { verifiedCitations } from '../../domain/citations.js';
import { DomainError } from '../../domain/errors.js';
import {
  MAX_QUESTION_CHARS,
  NOT_COVERED_MESSAGE,
  isNotCovered,
  UNAVAILABLE_MESSAGE,
  buildPrompt,
  normalizeQuestion,
} from '../../domain/prompt.js';
import { CircuitBreaker } from '../circuit-breaker.js';
import type {
  AccessStore,
  AnswerCache,
  AppLogger,
  ChunkRepository,
  Citation,
  Clock,
  EmbeddingProvider,
  LlmProvider,
  MessageRepository,
  RateLimiter,
  RetrievedChunk,
} from '../ports/index.js';

export type AskEvent =
  | { type: 'token'; text: string }
  | { type: 'done'; citations: Citation[]; cached: boolean }
  | { type: 'error'; code: 'ASSISTANT_UNAVAILABLE'; message: string };

export interface AskDeps {
  chunks: ChunkRepository;
  access: AccessStore;
  limiter: RateLimiter;
  cache: AnswerCache;
  embeddings: EmbeddingProvider;
  llm: LlmProvider;
  messages: MessageRepository;
  breaker: CircuitBreaker;
  clock: Clock;
  logger: AppLogger;
  minSimilarity: number;
  llmTimeoutMs: number;
  topK?: number;
  newId?: () => string;
  /** Modelo de lenguaje y de embeddings: una respuesta guardada solo vale para los mismos modelos. */
  modelTag?: string;
}

const cacheKey = (lessonId: string, sourceHash: string, modelTag: string, question: string) =>
  `ai:ans:${createHash('sha256')
    .update(`${lessonId}\u0000${sourceHash}\u0000${modelTag}\u0000${normalizeQuestion(question)}`)
    .digest('hex')}`;

const unavailable = (): AskEvent => ({
  type: 'error',
  code: 'ASSISTANT_UNAVAILABLE',
  message: UNAVAILABLE_MESSAGE,
});

/** Trocea un texto ya completo en eventos `token` (respuestas de la caché o mensajes fijos). */
function* tokensOf(text: string): Generator<AskEvent> {
  for (const part of text.match(/\S+\s*/g) ?? [text]) yield { type: 'token', text: part };
}

/**
 * RF-16/RF-17. `prepare` hace todo lo que puede fallar *antes* de abrir el flujo (acceso, límite,
 * validación) y lanza `DomainError`; luego devuelve los eventos SSE. Las fallas del LLM no lanzan: salen
 * como un evento `error` en español y la clase sigue funcionando.
 */
export class AskQuestionUseCase {
  constructor(private readonly d: AskDeps) {}

  async prepare(input: {
    userId: string;
    lessonId: string;
    question: string;
  }): Promise<AsyncIterable<AskEvent>> {
    const question = input.question.trim();
    if (question.length === 0 || question.length > MAX_QUESTION_CHARS) {
      throw new DomainError(
        'VALIDATION_ERROR',
        `La pregunta debe tener entre 1 y ${MAX_QUESTION_CHARS} caracteres`,
      );
    }
    const transcript = await this.d.chunks.transcriptOf(input.lessonId);
    if (!transcript) {
      throw new DomainError(
        'ASSISTANT_NOT_READY',
        'El asistente aún no está disponible para esta clase',
      );
    }
    const now = this.d.clock.now();
    let allowed: boolean;
    try {
      allowed = await this.d.access.has(input.userId, transcript.courseId, now);
    } catch {
      throw new DomainError(
        'SERVICE_UNAVAILABLE',
        'El servicio no está disponible temporalmente. Inténtalo de nuevo en unos segundos.',
      );
    }
    if (!allowed) {
      throw new DomainError(
        'NO_ACCESS',
        'No tienes acceso a este curso. Inscríbete o renueva tu acceso para usar el asistente.',
      );
    }
    let limit;
    try {
      limit = await this.d.limiter.hit(input.userId, now);
    } catch {
      throw new DomainError(
        'SERVICE_UNAVAILABLE',
        'El servicio no está disponible temporalmente. Inténtalo de nuevo en unos segundos.',
      );
    }
    if (!limit.allowed) {
      const minutes = Math.max(1, Math.ceil(limit.retryAfterSeconds / 60));
      throw new DomainError(
        'RATE_LIMITED',
        `Llegaste al límite de 20 mensajes por hora. Podrás preguntar de nuevo en ${minutes} min.`,
        {
          retryAfterSeconds: limit.retryAfterSeconds,
        },
      );
    }
    return this.events({ ...input, question }, transcript);
  }

  private async *events(
    input: { userId: string; lessonId: string; question: string },
    transcript: { courseId: string; sourceHash: string },
  ): AsyncGenerator<AskEvent> {
    const { cache, messages } = this.d;
    const newId = this.d.newId ?? randomUUID;
    const key = cacheKey(
      input.lessonId,
      transcript.sourceHash,
      this.d.modelTag ?? '',
      input.question,
    );
    const save = (answer: string, chunkIds: string[], cached: boolean) =>
      messages
        .save({
          id: newId(),
          userId: input.userId,
          lessonId: input.lessonId,
          courseId: transcript.courseId,
          question: input.question,
          answer,
          chunkIds,
          cached,
        })
        .catch((err) => this.d.logger.warn({ err: String(err) }, 'no se pudo guardar el mensaje'));

    // 1) caché de 24 h
    const hit = await cache.get(key).catch(() => null);
    if (hit) {
      yield* tokensOf(hit.answer);
      await save(hit.answer, hit.chunkIds, true);
      yield { type: 'done', citations: hit.citations, cached: true };
      return;
    }

    // 2) recuperación vectorial, siempre filtrada por esta clase
    let relevant: RetrievedChunk[];
    try {
      const embedding = await this.d.embeddings.embedQuery(input.question);
      relevant = (await this.d.chunks.topK(input.lessonId, embedding, this.d.topK ?? 5)).filter(
        (c) => c.similarity >= this.d.minSimilarity,
      );
    } catch (err) {
      this.d.logger.error({ err: String(err) }, 'asistente: falló la recuperación');
      yield unavailable();
      return;
    }
    if (relevant.length === 0) {
      // DA-002: sin contenido relevante no se llama al LLM
      yield* tokensOf(NOT_COVERED_MESSAGE);
      await save(NOT_COVERED_MESSAGE, [], false);
      yield { type: 'done', citations: [], cached: false };
      return;
    }

    // 3) LLM con interruptor y tiempo máximo
    if (!this.d.breaker.allow()) {
      yield unavailable();
      return;
    }
    const prompt = buildPrompt(input.question, relevant);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.d.llmTimeoutMs);
    let answer = '';
    try {
      for await (const text of this.d.llm.stream({ ...prompt, signal: controller.signal })) {
        answer += text;
        yield { type: 'token', text };
      }
      if (answer.trim() === '') throw new Error('respuesta vacía');
      this.d.breaker.success();
    } catch (err) {
      this.d.breaker.failure();
      this.d.logger.warn(
        { err: controller.signal.aborted ? 'tiempo agotado' : String(err), model: this.d.modelTag },
        'asistente: falló el LLM',
      );
      yield unavailable();
      return;
    } finally {
      clearTimeout(timer);
      // Si el cliente se desconectó (o ya terminó), se corta la llamada al proveedor.
      controller.abort();
    }
    // Un «no se trató» no cita nada, aunque se hayan recuperado fragmentos poco relacionados.
    const citations = isNotCovered(answer) ? [] : verifiedCitations(answer, relevant);
    const chunkIds = relevant.map((c) => c.id);
    await cache.set(key, { answer, citations, chunkIds }).catch(() => undefined);
    await save(answer, chunkIds, false);
    yield { type: 'done', citations, cached: false };
  }
}
