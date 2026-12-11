export interface Clock {
  now(): Date;
}
export interface AppLogger {
  info(obj: object, msg?: string): void;
  warn(obj: object, msg?: string): void;
  error(obj: object, msg?: string): void;
}

/** Embeddings de 384 dimensiones (E5: prefijos `query:` y `passage:` los pone el adaptador). */
export interface EmbeddingProvider {
  /** Identifica el modelo de vectores; si cambia, las clases deben re-ingestarse. */
  readonly modelId: string;
  embedQuery(text: string): Promise<number[]>;
  embedPassages(texts: string[]): Promise<number[][]>;
}

export interface LlmRequest {
  system: string;
  user: string;
  signal: AbortSignal;
}
/** Respuesta del modelo en streaming (fragmentos de texto). Lanza si el proveedor falla. */
export interface LlmProvider {
  stream(req: LlmRequest): AsyncIterable<string>;
}

/** Subtítulos (WebVTT) de un video; `null` si aún no existen. Lanza si el servicio no responde. */
export interface CaptionsClient {
  fetchVtt(videoUid: string): Promise<string | null>;
}

/** Clase y curso de un video de Stream (API interna del catálogo); `null` si no hay clase publicada. */
export interface LessonDirectory {
  byVideo(videoUid: string): Promise<{ lessonId: string; courseId: string } | null>;
}

export interface StoredChunk {
  position: number;
  startSeconds: number;
  endSeconds: number;
  text: string;
  embedding: number[];
}
export interface RetrievedChunk {
  id: string;
  startSeconds: number;
  endSeconds: number;
  text: string;
  /** 1 − distancia coseno (1 = idéntico). */
  similarity: number;
}
export interface ChunkRepository {
  transcriptOf(
    lessonId: string,
  ): Promise<{ courseId: string; sourceHash: string; embeddingModel: string | null } | null>;
  /** Reemplaza los fragmentos de la clase de forma atómica. */
  replaceLesson(input: {
    lessonId: string;
    courseId: string;
    sourceHash: string;
    embeddingModel: string;
    chunks: StoredChunk[];
    at: Date;
  }): Promise<void>;
  /** Spec 015: borra fragmentos y transcripción de la clase (video quitado). */
  removeLesson(lessonId: string): Promise<void>;
  /** Los `k` fragmentos más cercanos **de esa clase**. */
  topK(lessonId: string, embedding: number[], k: number): Promise<RetrievedChunk[]>;
}

export interface ChatMessageInput {
  id: string;
  userId: string;
  lessonId: string;
  courseId: string;
  question: string;
  answer: string;
  chunkIds: string[];
  cached: boolean;
}
export interface MessageRepository {
  save(m: ChatMessageInput): Promise<void>;
}

export interface AccessStore {
  has(userId: string, courseId: string, now: Date): Promise<boolean>;
}

export interface RateLimiter {
  hit(userId: string, now: Date): Promise<{ allowed: boolean; retryAfterSeconds: number }>;
}

export interface Citation {
  startSeconds: number;
  label: string;
}
export interface CachedAnswer {
  answer: string;
  citations: Citation[];
  chunkIds: string[];
}
export interface AnswerCache {
  get(key: string): Promise<CachedAnswer | null>;
  set(key: string, value: CachedAnswer): Promise<void>;
}

export interface FrequentQuestion {
  lessonId: string;
  question: string;
  /** Veces que se hizo (mensajes). */
  count: number;
  /** Estudiantes distintos que la hicieron: solo se muestran las preguntas de 2 o más (privacidad). */
  students: number;
}
export interface QuestionStats {
  /** `courseId` ausente = todos los cursos (Dirección). */
  frequent(input: { courseId?: string; since: Date; limit: number }): Promise<FrequentQuestion[]>;
}
/** Dueño del curso (API interna del catálogo); `null` si el curso no existe o no está publicado. */
export interface CourseOwners {
  teacherOf(courseId: string): Promise<string | null>;
}

// ---- Spec 015 (US3): subtítulos propios con Whisper

export type CaptionsStatus = 'pending' | 'running' | 'ready' | 'failed';

/** Trabajo reclamado de `ai.lesson_captions` (con _lease_). */
export interface CaptionsJob {
  lessonId: string;
  courseId: string;
  videoId: string;
  durationSeconds: number;
  attempts: number;
  /** Spec 017 (R-08): video del borrador de un curso vivo; se genera el VTT pero no se ingiere el RAG. */
  staged?: boolean;
}

export interface CaptionsStatusView {
  lessonId: string;
  status: CaptionsStatus;
  attempts: number;
  nextAttemptAt: Date | null;
  lastError: string | null;
}

export interface CaptionsRepository {
  /** `lesson.video.ready`: crea la fila o la reinicia si el video cambió (idempotente por clase + video). */
  upsertForVideo(i: {
    lessonId: string;
    courseId: string;
    videoId: string;
    durationSeconds: number;
    now: Date;
  }): Promise<'created' | 'reset' | 'unchanged'>;
  /** `lesson.video.removed`: borra la fila; devuelve el video que tenía (o `null`). */
  removeLesson(lessonId: string): Promise<string | null>;
  /**
   * Spec 017: `lesson.video.staged` crea el trabajo del video del borrador (por video, sin tocar la fila de la
   * clase). Las demás operaciones de trabajo (`renewLease`, `isCurrent`, `markReady`, `reschedule`) aplican a
   * ambas filas por clase + video.
   */
  upsertStaged(i: {
    lessonId: string;
    courseId: string;
    videoId: string;
    durationSeconds: number;
    now: Date;
  }): Promise<'created' | 'unchanged'>;
  /** Al aprobarse (o quitarse) el video, su trabajo de borrador ya no hace falta. */
  removeStaged(videoId: string): Promise<void>;
  /** Reclama la siguiente fila vencida (`pending` con `next_attempt_at` ≤ ahora, o `running` con _lease_ vencido). */
  claimNext(now: Date, leaseMs: number): Promise<CaptionsJob | null>;
  renewLease(lessonId: string, videoId: string, until: Date): Promise<boolean>;
  /** Sigue siendo el video vigente de la clase y el trabajo está en curso. */
  isCurrent(lessonId: string, videoId: string): Promise<boolean>;
  markReady(lessonId: string, videoId: string, now: Date): Promise<boolean>;
  reschedule(
    lessonId: string,
    videoId: string,
    s: {
      status: 'pending' | 'failed';
      attempts: number;
      nextAttemptAt: Date;
      lastError: string | null;
    },
    now: Date,
  ): Promise<void>;
  listCourse(courseId: string): Promise<CaptionsStatusView[]>;
  /** Solo desde `failed`: `attempts = 0`, `pending`. */
  retry(courseId: string, lessonId: string, now: Date): Promise<'ok' | 'not_failed' | 'not_found'>;
}

export interface AudioPart {
  index: number;
  offsetSeconds: number;
  durationSeconds: number;
  bytes: Uint8Array;
  mime: string;
}
/** Extrae el audio del video en partes comprimidas (Opus) con su desfase. */
export interface AudioExtractor {
  extract(sourceUrl: string, partSeconds: number, totalSeconds: number): AsyncIterable<AudioPart>;
}

export interface TranscriptSegment {
  start: number;
  end: number;
  text: string;
}
/** Error del proveedor de transcripción; `retryAfterSeconds` en 429. Nunca lleva la llave. */
export class TranscriberError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'TranscriberError';
  }
}
export interface Transcriber {
  transcribe(audio: Uint8Array, mime: string, language: 'es'): Promise<TranscriptSegment[]>;
}

/** VTT en el bucket junto al video; URL firmada de lectura para ffmpeg. */
export interface CaptionsStore {
  put(videoId: string, vtt: string): Promise<void>;
  /** Spec 017: ya hay VTT del video (se generó mientras estaba en el borrador). */
  has(videoId: string): Promise<boolean>;
  remove(videoId: string): Promise<void>;
  sourceUrl(videoId: string, ttlSeconds: number): Promise<string>;
}

export interface TranscriptionQuota {
  /** Reserva segundos de audio y solicitudes (mínimo 10 s por solicitud) o dice cuándo reintentar. */
  reserve(
    i: { seconds: number; requests: number },
    now: Date,
  ): Promise<{ ok: true } | { ok: false; retryAt: Date }>;
}

/** Una transcripción a la vez en todo el sistema (FR-019). */
export interface TranscriptionLock {
  acquire(): Promise<string | null>;
  renew(token: string): Promise<boolean>;
  release(token: string): Promise<void>;
}
