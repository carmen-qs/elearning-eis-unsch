import type { CourseStatus, CourseTerms } from '../../domain/course.js';
import type { CourseDraft } from '../../domain/course-draft.js';
import type { Review, RatingDelta } from '../../domain/review.js';
import type { Submission } from '../../domain/submission.js';
import type { AuditLog } from './audit-log.js';
import type {
  ManagedCourseDto,
  ManagedCourseSummaryDto,
  SubmissionDto,
  AuditFilter,
  AuditItemDto,
} from './course-dtos.js';
import type { Outbox } from './outbox.js';

export interface CategoryRecord {
  id: string;
  slug: string;
  name: string;
  description: string;
}

/** Curso tal como lo ve la lógica de escritura (`data-model.md` `courses.*`). */
export interface CourseRecord extends CourseTerms {
  id: string;
  slug: string;
  title: string;
  description: string;
  category: CategoryRecord;
  teacherId: string;
  teacherName: string;
  status: CourseStatus;
  /** Bloqueo optimista (`courses.version`). */
  version: number;
  rejectionReason: string | null;
  publishedAt: Date | null;
  durationSeconds: number;
  lessonCount: number;
  ratingSum: number;
  ratingCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface NewCourse {
  id: string;
  slug: string;
  title: string;
  description: string;
  categoryId: string;
  teacherId: string;
  teacherName: string;
  terms: CourseTerms;
}

export interface CoursePatch {
  title?: string;
  /** Spec 017 (US3): transferencia a otro docente. */
  teacherId?: string;
  description?: string;
  categoryId?: string;
  teacherName?: string;
  status?: CourseStatus;
  rejectionReason?: string | null;
  publishedAt?: Date | null;
  durationSeconds?: number;
  lessonCount?: number;
  terms?: CourseTerms;
}

/** Temario: el orden del arreglo es la posición (1, 2, 3…). */
export interface SyllabusSection {
  id: string;
  title: string;
  /** `videoId`: video vigente de la clase (`lessons.stream_video_uid`); solo lo informa `syllabusOf`. */
  lessons: Array<{ id: string; title: string; durationSeconds: number; videoId?: string | null }>;
}

/** Operaciones de escritura, siempre dentro de una transacción (`UnitOfWork`). */
export interface CourseWriter {
  /** Lanza `DomainError('SLUG_TAKEN')` si el slug ya existe. */
  insert(course: NewCourse): Promise<void>;
  /** `SELECT … FOR UPDATE`. `null` si no existe. */
  lock(courseId: string): Promise<CourseRecord | null>;
  /** `UPDATE … WHERE version = $n` e incrementa la versión. `false` si la versión ya cambió. */
  update(
    courseId: string,
    expectedVersion: number,
    patch: CoursePatch,
    now: Date,
  ): Promise<boolean>;
  syllabusOf(courseId: string): Promise<SyllabusSection[]>;
  /** Reemplaza el árbol conservando los ids informados; recalcula posiciones. */
  replaceSyllabus(courseId: string, sections: SyllabusSection[]): Promise<void>;
  /** Spec 017: video vigente de cada clase al aprobar una versión (`lessons.stream_video_uid`). */
  setLessonVideos(
    courseId: string,
    videos: Array<{ lessonId: string; videoId: string | null }>,
  ): Promise<void>;
}

/** Spec 017 (US7, data-model.md §2.2): versión en borrador de un curso vivo y sus videos `staged`. */
export interface CourseDraftWriter {
  /** `SELECT … FOR UPDATE` del borrador del curso; `null` si no hay. */
  lock(courseId: string): Promise<CourseDraft | null>;
  save(draft: CourseDraft): Promise<void>;
  remove(courseId: string): Promise<void>;
  /** Hay subidas `uploading`/`processing` en el curso (no se envía a revisión hasta que terminen). */
  hasPendingVideos(courseId: string): Promise<boolean>;
  /** Videos del borrador aprobados: dejan de ser `staged`. */
  promoteVideos(videoIds: string[]): Promise<void>;
  /** Borra filas de video (el trigger encola sus objetos): reemplazados al aprobar o descartados. */
  dropVideos(videoIds: string[]): Promise<void>;
}

export interface SubmissionDecision {
  status: 'approved' | 'rejected' | 'withdrawn';
  decidedBy: string;
  decidedAt: Date;
  reason?: string | null;
}

export interface SubmissionWriter {
  insert(submission: Submission): Promise<void>;
  findPending(courseId: string): Promise<Submission | null>;
  /** Lectura sin bloqueo: sirve para saber qué curso bloquear primero (siempre curso → revisión). */
  findById(submissionId: string): Promise<Submission | null>;
  /** `SELECT … FOR UPDATE`. */
  lock(submissionId: string): Promise<Submission | null>;
  decide(submissionId: string, decision: SubmissionDecision): Promise<void>;
}

export interface CategoryWriter {
  findById(id: string): Promise<CategoryRecord | null>;
  /** Lanza `DomainError('CONFLICT')` si el nombre o el identificador ya existen. */
  insert(category: CategoryRecord): Promise<void>;
  update(id: string, patch: { name?: string; description?: string }): Promise<void>;
}

export interface ReviewPatch {
  rating?: number;
  comment?: string;
  editedAt?: Date | null;
  hiddenAt?: Date | null;
  hiddenBy?: string | null;
  hiddenReason?: string | null;
}

export interface ReviewWriter {
  /** Lanza `DomainError('REVIEW_EXISTS')` si el estudiante ya reseñó el curso. */
  insert(review: Review): Promise<void>;
  /** `SELECT … FOR UPDATE` de la reseña del estudiante en el curso. */
  lockMine(courseId: string, studentId: string): Promise<Review | null>;
  lockById(reviewId: string): Promise<Review | null>;
  update(reviewId: string, patch: ReviewPatch): Promise<void>;
  /** `UPDATE courses SET rating_sum = rating_sum + $s, rating_count = rating_count + $c` (atómico). */
  adjustRating(courseId: string, delta: RatingDelta): Promise<void>;
}

/** Repositorios ligados a una misma transacción: lo escrito se confirma o se revierte junto. */
export interface Tx {
  courses: CourseWriter;
  submissions: SubmissionWriter;
  categories: CategoryWriter;
  reviews: ReviewWriter;
  drafts: CourseDraftWriter;
  audit: AuditLog;
  outbox: Outbox;
}

export interface UnitOfWork {
  run<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

/** Lo mínimo de un curso para decidir si admite reseñas. */
export interface CourseRef {
  id: string;
  slug: string;
  status: CourseStatus;
  teacherId: string;
  category: CategoryRecord;
}

/** Lecturas de gestión: siempre del **primario** (una lectura tras escribir no puede ir a la réplica). */
export interface CourseReader {
  courseRefBySlug(slug: string): Promise<CourseRef | null>;
  courseRefById(courseId: string): Promise<CourseRef | null>;
  findReview(courseId: string, studentId: string): Promise<Review | null>;
  /**
   * Spec 017: por defecto (vista del docente dueño) el borrador de un curso vivo reemplaza los datos publicados;
   * la Dirección pide `overlayDraft: false` y ve lo publicado (los cambios, con el diff de la revisión).
   */
  getManaged(
    courseId: string,
    opts?: { includeHistory?: boolean; overlayDraft?: boolean },
  ): Promise<ManagedCourseDto | null>;
  listByTeacher(
    teacherId: string,
    opts: { status?: CourseStatus; cursor?: string; limit: number },
  ): Promise<Page<ManagedCourseSummaryDto>>;
  /** Spec 017 (US4): auditoría de cursos, de la más reciente a la más antigua; el cursor es el id. */
  listAudit(
    filter: AuditFilter,
    opts: { cursor?: string; limit: number },
  ): Promise<Page<AuditItemDto>>;
  /** Spec 017: todos los cursos para la Dirección; `q` busca en el título y el nombre del docente. */
  listManaged(opts: {
    status?: CourseStatus;
    q?: string;
    cursor?: string;
    limit: number;
  }): Promise<Page<ManagedCourseSummaryDto>>;
  listSubmissions(opts: {
    status: Submission['status'];
    cursor?: string;
    limit: number;
  }): Promise<Page<SubmissionDto>>;
}
