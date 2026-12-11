export interface Clock {
  now(): Date;
}

export interface AppLogger {
  info(obj: object, msg?: string): void;
  warn(obj: object, msg?: string): void;
  error(obj: object, msg?: string): void;
}

export interface OutlineLesson {
  id: string;
  durationSeconds: number;
  position: number;
  videoUid: string | null;
  /** Spec 015: hay un video subido que aún se valida (409 `VIDEO_PROCESSING` si no hay otro vigente). */
  videoPending?: boolean;
}

export interface CourseOutline {
  courseId: string;
  slug: string;
  /** Título y docente: los usa el servicio de certificados. */
  title: string;
  /** Dueño del curso: el panel del docente solo muestra estadísticas de sus cursos. */
  teacherId: string;
  teacherName: string;
  minProgressPct: number | null;
  /** Spec 015: estado del curso en el catálogo (siempre `published` sin `review`). */
  status?: 'draft' | 'in_review' | 'published' | 'rejected' | 'coming_soon';
  lessons: OutlineLesson[];
}

export class OutlineUnavailableError extends Error {
  constructor() {
    super('El catálogo no está disponible');
    this.name = 'OutlineUnavailableError';
  }
}

/** Temario del catálogo (API interna). `null` si el curso no existe o no está publicado. */
export interface OutlineSource {
  /**
   * Sin opciones: solo cursos publicados. `review` (spec 015, FR-030; solo para la Dirección): también borradores y
   * cursos en revisión, con su `status`, con una caché aparte.
   */
  get(courseId: string, opts?: OutlineOptions): Promise<CourseOutline | null>;
}

export interface OutlineOptions {
  review?: boolean;
  /**
   * Spec 015: la copia guardada puede ser de antes de que un video quedara listo. Con `fresh` se relee el catálogo si
   * la copia tiene más de unos segundos (tope por curso, para no saturarlo con clases que de verdad no tienen video).
   */
  fresh?: boolean;
  /**
   * Spec 017 (R-08): la versión en borrador del curso (o lo vigente, en cualquier estado, si no hay). Solo para la
   * docente dueña y la Dirección; tiene su propia copia corta.
   */
  draft?: boolean;
}

export interface SignedPlayback {
  /** `file`: MP4/WebM firmado (CloudFront, S3/MinIO); `stream`: HLS de Cloudflare Stream (opción). */
  kind: 'file' | 'stream';
  url: string;
  /** Solo `stream`. */
  embedUrl: string | null;
  /** Subtítulos WebVTT con la misma vigencia (`null` en `stream`). */
  captionsUrl: string | null;
  expiresAt: Date;
}

/** Firma el acceso a un video (y sus subtítulos). Nunca llama a la red. */
export interface VideoSigner {
  sign(videoUid: string, ttlSeconds: number, now: Date): Promise<SignedPlayback>;
}

export interface AccessStore {
  /** Acceso vigente (inscripción sin vencer). Lanza si Redis y la base fallan. */
  has(userId: string, courseId: string, now: Date): Promise<boolean>;
}

export interface Heartbeat {
  userId: string;
  courseId: string;
  lessonId: string;
  positionSeconds: number;
  completed: boolean;
}

export interface DirtyEntry extends Heartbeat {
  member: string;
  version: number;
  at: Date;
}

export interface HeartbeatStore {
  /** `throttled` si ya hubo un latido de esta clase en los últimos 5 s (y no completa la clase). */
  record(h: Heartbeat, now: Date): Promise<'recorded' | 'throttled'>;
  /** Latidos aún no volcados (o ya volcados que siguen en Redis) de varias clases de un estudiante. */
  overlay(
    userId: string,
    lessonIds: string[],
  ): Promise<Map<string, { positionSeconds: number; completed: boolean }>>;
  claimDirty(limit: number): Promise<DirtyEntry[]>;
  /** Quita del conjunto de sucios los que no cambiaron de versión desde que se leyeron. */
  ack(entries: DirtyEntry[]): Promise<void>;
}

export interface LessonProgressRow {
  lessonId: string;
  positionSeconds: number;
  completed: boolean;
}

export interface DomainEvent {
  type: 'course.completed';
  occurredAt: string;
  requestId: string;
  payload: Record<string, unknown>;
}

export interface Tx {
  /** UPSERT por lote; `completed` es pegajoso. */
  upsertProgress(rows: DirtyEntry[], now: Date): Promise<void>;
  appendEvents(rows: DirtyEntry[], now: Date): Promise<void>;
  completedCount(userId: string, courseId: string, lessonIds: string[]): Promise<number>;
  /** `true` si es la primera vez (la fila no existía). */
  markCourseCompleted(userId: string, courseId: string, now: Date): Promise<boolean>;
  outbox: { add(events: DomainEvent[]): Promise<void> };
}

export interface UnitOfWork {
  run<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
}

export interface ProgressReader {
  lessonProgress(userId: string, courseId: string): Promise<LessonProgressRow[]>;
  enrollmentExpiry(
    userId: string,
    courseId: string,
  ): Promise<{ exists: boolean; expiresAt: Date | null }>;
}

export interface EventPublisher {
  publish(event: DomainEvent): Promise<void>;
}

export interface OutboxRow {
  id: number;
  attempts: number;
  createdAt: Date;
  payload: DomainEvent;
}

export interface OutboxStore {
  claim(limit: number, leaseMs: number, now: Date): Promise<OutboxRow[]>;
  markProcessed(id: number, now: Date): Promise<void>;
  markFailed(id: number, error: string, retryAt: Date): Promise<void>;
  oldestPendingAgeMs(now: Date): Promise<number | null>;
  deleteProcessedBefore(before: Date): Promise<number>;
}

export interface LessonStat {
  lessonId: string;
  /** Estudiantes que la completaron. */
  completed: number;
  /** Estudiantes que la empezaron (posición > 0). */
  started: number;
}
export interface CourseStats {
  enrolled: number;
  learners: number;
  completedCourse: number;
  /** Avance medio de todos los inscritos (0–100; quienes no han empezado cuentan 0). */
  averageProgressPct: number;
  lessons: LessonStat[];
}
export interface TopCourse {
  courseId: string;
  learners: number;
  enrolled: number;
}
/** Estadísticas agregadas: nunca identifican estudiantes. */
export interface StatsReader {
  courseStats(courseId: string, lessonIds: string[]): Promise<CourseStats>;
  topCourses(since: Date, limit: number): Promise<TopCourse[]>;
}
