import type { LessonVideoStatus, VideoContentType } from '../../domain/lesson-video.js';

/** Fila de `catalog.lesson_videos` (data-model.md §1.2). */
export interface LessonVideoRecord {
  id: string;
  lessonId: string;
  courseId: string;
  status: LessonVideoStatus;
  contentType: VideoContentType;
  sizeBytes: number;
  declaredDurationSeconds: number;
  durationSeconds: number | null;
  multipartUploadId: string | null;
  partSizeBytes: number | null;
  rejectionReason: string | null;
  uploadExpiresAt: Date;
  createdAt: Date;
  readyAt: Date | null;
}

export interface LessonRef {
  lessonId: string;
  courseId: string;
  teacherId: string;
  /**
   * Video vigente (`lessons.stream_video_uid`). Spec 017: en un curso vivo con borrador, el de la clase en el
   * borrador (la clase puede existir solo allí).
   */
  currentVideoId: string | null;
  /** Spec 017: el curso está `published` o `coming_soon`; sus videos van al borrador (`staged`). */
  courseLive: boolean;
}

/** Spec 017 (R-08): prepara el borrador de un curso vivo para cambiar el video de una de sus clases. */
export interface DraftVideoGate {
  /** Crea el borrador si falta; `NOT_FOUND` si la clase no está en él; `COURSE_LOCKED` si está en revisión. */
  prepare(i: { courseId: string; lessonId: string; actorId: string }): Promise<void>;
}

export type NewUpload = Omit<
  LessonVideoRecord,
  'status' | 'durationSeconds' | 'rejectionReason' | 'createdAt' | 'readyAt'
> & { createdBy: string };

export interface CourseVideoRow {
  lessonId: string;
  current: { videoId: string; durationSeconds: number | null; readyAt: Date | null } | null;
  pending: { uploadId: string; status: 'uploading' | 'processing' } | null;
  lastRejection: { reason: string; at: Date } | null;
}

export interface ReadyResult {
  lessonId: string;
  courseId: string;
  replacedVideoId: string | null;
}

export interface LessonVideoRepository {
  findLesson(courseId: string, lessonId: string): Promise<LessonRef | null>;
  courseOwner(courseId: string): Promise<string | null>;
  /**
   * Bloquea la clase, cancela otra subida `uploading` (sus objetos van a la cola de borrado) e inserta la nueva.
   * `processing` si ya hay un video procesándose para la clase (no se crea nada).
   */
  createUpload(u: NewUpload): Promise<'created' | 'processing'>;
  findUpload(lessonId: string, uploadId: string): Promise<LessonVideoRecord | null>;
  /** `uploading` → `to`; `false` si ya no estaba `uploading`. `cancelled`/`expired` encolan el borrado. */
  leaveUploading(id: string, to: 'processing' | 'cancelled'): Promise<boolean>;
  /** Quita el video vigente de la clase: `lesson.video.removed` al outbox y objetos a la cola de borrado. */
  removeCurrent(lesson: LessonRef, requestId: string, now: Date): Promise<boolean>;
  /**
   * Spec 017: deja la clase sin video en el borrador del curso vivo (lo publicado no cambia). Un video que solo
   * estaba en el borrador se borra.
   */
  removeDraftVideo(courseId: string, lessonId: string): Promise<boolean>;
  listCourse(courseId: string): Promise<CourseVideoRow[]>;

  // Trabajos en segundo plano (cualquier instancia; el *lease* evita el doble trabajo).
  claimProcessing(now: Date, leaseMs: number): Promise<LessonVideoRecord | null>;
  /**
   * `processing` → `ready` en una transacción: vigente de la clase, duración de la clase y del curso, borrado del
   * vigente anterior y outbox `lesson.video.ready` (y caché si el curso está publicado). `null` si ya no aplica.
   * Spec 017: en un curso vivo el video queda `staged`, su id va al borrador (lo vivo no cambia) y se emite
   * `lesson.video.staged`; sin borrador o sin la clase en él, el video se descarta.
   */
  markReady(
    id: string,
    durationSeconds: number,
    now: Date,
    requestId: string,
  ): Promise<ReadyResult | null>;
  /** `processing` → `rejected` con su motivo; el objeto va a la cola de borrado. */
  markRejected(id: string, reason: string): Promise<boolean>;
  /** `uploading` vencidas → `expired` (a la cola de borrado). Devuelve cuántas. */
  expireDue(now: Date): Promise<number>;
  takeDeletions(limit: number): Promise<string[]>;
  deletionDone(videoId: string): Promise<void>;
  /** Spec 017: borra los videos `staged` que ningún borrador ni clase usa, listos antes de `before`. */
  purgeOrphanStaged(before: Date): Promise<number>;
  deletionFailed(videoId: string): Promise<void>;
  /** Borra filas terminales (`rejected`, `cancelled`, `expired`) anteriores a `before`. */
  purgeTerminal(before: Date): Promise<number>;
}
