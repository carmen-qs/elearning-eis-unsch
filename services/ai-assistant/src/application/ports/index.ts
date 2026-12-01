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
