import {
  UPLOAD_TTL_MS,
  uploadPlan,
  validateUploadRequest,
  videoObjectKey,
  type LessonVideoStatus,
  type VideoContentType,
  type VideoLimits,
} from '../../../domain/lesson-video.js';
import { DomainError } from '../../../domain/errors.js';
import type { Clock } from '../../ports/clock.js';
import type {
  DraftVideoGate,
  LessonRef,
  LessonVideoRecord,
  LessonVideoRepository,
} from '../../ports/lesson-video-repository.js';
import type { UploadedPart, VideoStorage } from '../../ports/video-storage.js';

/**
 * Subida directa del video de una clase (spec 015, US1, contracts/catalog-video-upload.md). El servicio solo
 * autoriza, prefirma y registra el estado: los bytes van del navegador al almacenamiento.
 */
export interface VideoDeps {
  repo: LessonVideoRepository;
  storage: VideoStorage;
  clock: Clock;
  /** Id del video: UUID v4 en hex (32 caracteres). */
  newVideoId: () => string;
  limits: VideoLimits;
  /** Vigencia de las URLs prefirmadas de subida (s). */
  presignTtlSeconds: number;
  /** Despierta al relé del outbox. */
  kick: () => void;
  /** Despierta al trabajo de validación (si no, lo toma en su próximo ciclo). */
  kickValidation: () => void;
  /** Spec 017: borrador de los cursos vivos. */
  drafts: DraftVideoGate;
}

export interface VideoActor {
  id: string;
  role: 'student' | 'teacher' | 'director';
}

interface LessonInput {
  actor: VideoActor;
  courseId: string;
  lessonId: string;
}

interface UploadInput extends LessonInput {
  uploadId: string;
}

const FORBIDDEN = () =>
  new DomainError('FORBIDDEN', 'No tienes permiso para cambiar el video de esta clase');

const allowed = (actor: VideoActor, teacherId: string) =>
  actor.role === 'director' || (actor.role === 'teacher' && actor.id === teacherId);

/** Dueña del curso o Dirección (FR-001). */
async function authorize(deps: VideoDeps, i: LessonInput): Promise<LessonRef> {
  const lesson = await deps.repo.findLesson(i.courseId, i.lessonId);
  if (!lesson) throw new DomainError('NOT_FOUND', 'La clase no existe');
  if (!allowed(i.actor, lesson.teacherId)) throw FORBIDDEN();
  return lesson;
}

async function loadUpload(deps: VideoDeps, i: UploadInput): Promise<LessonVideoRecord> {
  await authorize(deps, i);
  const up = await deps.repo.findUpload(i.lessonId, i.uploadId);
  if (!up) throw new DomainError('NOT_FOUND', 'La subida no existe');
  return up;
}

const closed = () =>
  new DomainError('UPLOAD_CLOSED', 'Esta subida ya no está en curso. Vuelve a subir el video.');

const incomplete = () =>
  new DomainError(
    'UPLOAD_INCOMPLETE',
    'El video no terminó de subirse. Vuelve a intentarlo; las partes ya subidas no se repiten.',
  );

export interface CreateUploadInput extends LessonInput {
  fileName: string;
  contentType: string;
  sizeBytes: number;
  durationSeconds: number;
  requestId: string;
}

export type CreatedUpload =
  | {
      uploadId: string;
      mode: 'single';
      url: string;
      headers: Record<string, string>;
      expiresAt: string;
    }
  | { uploadId: string; mode: 'multipart'; partSize: number; partCount: number; expiresAt: string };

export async function createVideoUpload(
  deps: VideoDeps,
  i: CreateUploadInput,
): Promise<CreatedUpload> {
  validateUploadRequest(i, deps.limits);
  const lesson = await authorize(deps, i);
  if (lesson.courseLive) {
    await deps.drafts.prepare({ courseId: i.courseId, lessonId: i.lessonId, actorId: i.actor.id });
  }

  const id = deps.newVideoId();
  const key = videoObjectKey(id);
  const plan = uploadPlan(i.sizeBytes);
  const now = deps.clock.now();
  const uploadExpiresAt = new Date(now.getTime() + UPLOAD_TTL_MS);
  const multipartUploadId =
    plan.mode === 'multipart' ? await deps.storage.createMultipart(key, i.contentType) : null;

  const result = await deps.repo.createUpload({
    id,
    lessonId: i.lessonId,
    courseId: i.courseId,
    contentType: i.contentType as VideoContentType,
    sizeBytes: i.sizeBytes,
    declaredDurationSeconds: Math.max(1, Math.ceil(i.durationSeconds)),
    multipartUploadId,
    partSizeBytes: plan.mode === 'multipart' ? plan.partSize : null,
    uploadExpiresAt,
    createdBy: i.actor.id,
  });
  if (result === 'processing') {
    // Nada quedó registrado: se aborta el multipart recién creado (si falla, la regla de 1 día lo borra).
    if (multipartUploadId) await deps.storage.deleteVideo(id).catch(() => undefined);
    throw new DomainError(
      'VIDEO_PROCESSING',
      'Ya hay un video de esta clase procesándose. Espera unos segundos y vuelve a intentarlo.',
    );
  }

  if (plan.mode === 'single') {
    const put = await deps.storage.presignPut(key, i.contentType, deps.presignTtlSeconds);
    return {
      uploadId: id,
      mode: 'single',
      url: put.url,
      headers: put.headers,
      expiresAt: new Date(now.getTime() + deps.presignTtlSeconds * 1000).toISOString(),
    };
  }
  return {
    uploadId: id,
    mode: 'multipart',
    partSize: plan.partSize,
    partCount: plan.partCount,
    expiresAt: uploadExpiresAt.toISOString(),
  };
}

const partCountOf = (up: LessonVideoRecord) =>
  up.partSizeBytes ? Math.ceil(up.sizeBytes / up.partSizeBytes) : null;

const isOpen = (up: LessonVideoRecord, now: Date) =>
  up.status === 'uploading' && up.uploadExpiresAt.getTime() > now.getTime();

export async function presignUploadParts(
  deps: VideoDeps,
  i: UploadInput & { partNumbers: number[] },
): Promise<{ parts: Array<{ partNumber: number; url: string }>; expiresAt: string }> {
  const up = await loadUpload(deps, i);
  const now = deps.clock.now();
  if (!isOpen(up, now) || !up.multipartUploadId) throw closed();
  const count = partCountOf(up)!;
  const bad = i.partNumbers.filter((n) => n < 1 || n > count);
  if (bad.length > 0) {
    throw new DomainError('VALIDATION_ERROR', 'Los datos enviados no son válidos', [
      { campo: 'partNumbers', motivo: `Las partes van de 1 a ${count}` },
    ]);
  }
  const key = videoObjectKey(up.id);
  const parts = await Promise.all(
    i.partNumbers.map(async (partNumber) => ({
      partNumber,
      url: await deps.storage.presignPart(
        key,
        up.multipartUploadId!,
        partNumber,
        deps.presignTtlSeconds,
      ),
    })),
  );
  return {
    parts,
    expiresAt: new Date(now.getTime() + deps.presignTtlSeconds * 1000).toISOString(),
  };
}

export interface UploadState {
  uploadId: string;
  status: LessonVideoStatus;
  mode: 'single' | 'multipart';
  partSize: number | null;
  partCount: number | null;
  completedParts: UploadedPart[];
  rejectionReason: string | null;
}

export async function getVideoUpload(deps: VideoDeps, i: UploadInput): Promise<UploadState> {
  const up = await loadUpload(deps, i);
  const completedParts =
    up.status === 'uploading' && up.multipartUploadId
      ? await deps.storage.listParts(videoObjectKey(up.id), up.multipartUploadId)
      : [];
  return {
    uploadId: up.id,
    status: up.status,
    mode: up.multipartUploadId ? 'multipart' : 'single',
    partSize: up.partSizeBytes,
    partCount: partCountOf(up),
    completedParts,
    rejectionReason: up.rejectionReason,
  };
}

export async function completeVideoUpload(
  deps: VideoDeps,
  i: UploadInput & { parts: UploadedPart[] },
): Promise<{ status: 'processing' }> {
  const up = await loadUpload(deps, i);
  // Reintento del mismo cierre (la respuesta anterior se perdió): idempotente.
  if (up.status === 'processing') return { status: 'processing' };
  if (!isOpen(up, deps.clock.now())) throw closed();

  const key = videoObjectKey(up.id);
  if (up.multipartUploadId) {
    const count = partCountOf(up)!;
    const numbers = new Set(i.parts.map((p) => p.partNumber));
    const complete = numbers.size === count && [...numbers].every((n) => n >= 1 && n <= count);
    if (!complete) throw incomplete();
    const sorted = [...i.parts].sort((a, b) => a.partNumber - b.partNumber);
    if (!(await deps.storage.completeMultipart(key, up.multipartUploadId, sorted)))
      throw incomplete();
  }
  const head = await deps.storage.head(key);
  if (!head || head.sizeBytes !== up.sizeBytes) throw incomplete();

  if (!(await deps.repo.leaveUploading(up.id, 'processing'))) {
    const again = await deps.repo.findUpload(i.lessonId, up.id);
    if (again?.status !== 'processing') throw closed();
  }
  deps.kickValidation();
  return { status: 'processing' };
}

export async function cancelVideoUpload(deps: VideoDeps, i: UploadInput): Promise<void> {
  const up = await loadUpload(deps, i);
  if (up.status !== 'uploading' || !(await deps.repo.leaveUploading(up.id, 'cancelled'))) {
    throw closed();
  }
}

/** FR-008: la clase queda «sin video»; el asistente borra su transcripción. Idempotente. */
export async function removeLessonVideo(
  deps: VideoDeps,
  i: LessonInput & { requestId: string },
): Promise<void> {
  const lesson = await authorize(deps, i);
  if (lesson.courseLive) {
    // Spec 017 (FR-034): en un curso vivo se quita del borrador; lo publicado cambia al aprobar.
    await deps.drafts.prepare({ courseId: i.courseId, lessonId: i.lessonId, actorId: i.actor.id });
    await deps.repo.removeDraftVideo(i.courseId, i.lessonId);
    return;
  }
  if (!lesson.currentVideoId) return;
  if (await deps.repo.removeCurrent(lesson, i.requestId, deps.clock.now())) deps.kick();
}

export interface CourseVideoView {
  lessonId: string;
  video: { status: 'none' | 'ready'; durationSeconds: number | null; readyAt: string | null };
  pending: { uploadId: string; status: 'uploading' | 'processing' } | null;
  lastRejection: { reason: string; at: string } | null;
}

export async function listCourseVideos(
  deps: VideoDeps,
  i: { actor: VideoActor; courseId: string },
): Promise<CourseVideoView[]> {
  const owner = await deps.repo.courseOwner(i.courseId);
  if (!owner) throw new DomainError('NOT_FOUND', 'El curso no existe');
  if (!allowed(i.actor, owner)) throw FORBIDDEN();
  const rows = await deps.repo.listCourse(i.courseId);
  return rows.map((r) => ({
    lessonId: r.lessonId,
    video: r.current
      ? {
          status: 'ready',
          durationSeconds: r.current.durationSeconds,
          readyAt: r.current.readyAt?.toISOString() ?? null,
        }
      : { status: 'none', durationSeconds: null, readyAt: null },
    pending: r.pending,
    lastRejection: r.lastRejection
      ? { reason: r.lastRejection.reason, at: r.lastRejection.at.toISOString() }
      : null,
  }));
}
