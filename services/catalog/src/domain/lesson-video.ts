import { DomainError } from './errors.js';

/**
 * Video propio de una clase (spec 015, data-model.md §1.2). Sin dependencias externas: estados, límites y la
 * decisión de aceptar o rechazar lo que midió el servidor.
 */

export const VIDEO_CONTENT_TYPES = ['video/mp4', 'video/webm'] as const;
export type VideoContentType = (typeof VIDEO_CONTENT_TYPES)[number];

/** Hasta 100 MB se sube con un solo PUT; por encima, multipart (FR-004). */
export const SINGLE_UPLOAD_MAX_BYTES = 104_857_600;
/** Partes de al menos 10 MB (S3 exige ≥ 5 MB salvo la última) y como máximo 1 000 por video. */
export const MIN_PART_BYTES = 10_485_760;
const MAX_PLANNED_PARTS = 1_000;
/** Tolerancia de la duración medida frente al tope (contenedores redondean). */
export const DURATION_TOLERANCE_SECONDS = 2;
/** Una subida sin completar vence a las 24 h (FR-007). */
export const UPLOAD_TTL_MS = 24 * 3_600_000;

export const LESSON_VIDEO_STATUSES = [
  'uploading',
  'processing',
  'ready',
  'rejected',
  'cancelled',
  'expired',
] as const;
export type LessonVideoStatus = (typeof LESSON_VIDEO_STATUSES)[number];

const TRANSITIONS: Record<LessonVideoStatus, readonly LessonVideoStatus[]> = {
  uploading: ['processing', 'cancelled', 'expired'],
  processing: ['ready', 'rejected'],
  ready: [],
  rejected: [],
  cancelled: [],
  expired: [],
};

export const canTransition = (from: LessonVideoStatus, to: LessonVideoStatus): boolean =>
  TRANSITIONS[from].includes(to);

export function assertTransition(from: LessonVideoStatus, to: LessonVideoStatus): void {
  if (!canTransition(from, to)) {
    throw new DomainError(
      'UPLOAD_CLOSED',
      'Esta subida ya no está en curso. Vuelve a subir el video.',
    );
  }
}

export interface VideoLimits {
  maxBytes: number;
  maxSeconds: number;
}

export interface UploadRequest {
  contentType: string;
  sizeBytes: number;
  durationSeconds: number;
}

/** FR-002/FR-003: lo que declara el navegador. Se vuelve a medir en el servidor al procesar. */
export function validateUploadRequest(r: UploadRequest, limits: VideoLimits): void {
  if (!(VIDEO_CONTENT_TYPES as readonly string[]).includes(r.contentType)) {
    throw new DomainError('VIDEO_TYPE', 'Solo se aceptan videos MP4 o WebM');
  }
  if (r.sizeBytes > limits.maxBytes) {
    throw new DomainError(
      'VIDEO_TOO_LARGE',
      `El video supera el máximo de ${formatBytes(limits.maxBytes)}`,
    );
  }
  if (r.durationSeconds > limits.maxSeconds) {
    throw new DomainError(
      'VIDEO_TOO_LONG',
      `El video supera el máximo de ${Math.round(limits.maxSeconds / 60)} minutos`,
    );
  }
}

const formatBytes = (n: number) =>
  n >= 1024 ** 3
    ? `${Math.round((n / 1024 ** 3) * 10) / 10} GB`
    : `${Math.round(n / 1024 ** 2)} MB`;

/** `max(10 MB, ceil(tamaño / 1 000))`: nunca más de 1 000 partes. */
export const partSizeFor = (sizeBytes: number): number =>
  Math.max(MIN_PART_BYTES, Math.ceil(sizeBytes / MAX_PLANNED_PARTS));

export type UploadPlan =
  { mode: 'single' } | { mode: 'multipart'; partSize: number; partCount: number };

export function uploadPlan(sizeBytes: number): UploadPlan {
  if (sizeBytes <= SINGLE_UPLOAD_MAX_BYTES) return { mode: 'single' };
  const partSize = partSizeFor(sizeBytes);
  return { mode: 'multipart', partSize, partCount: Math.ceil(sizeBytes / partSize) };
}

/** Lo que el sondeo del servidor leyó del archivo (formatos con los nombres de MediaInfo). */
export interface ProbeResult {
  container: string | null;
  videoCodec: string | null;
  audioCodec: string | null;
  durationSeconds: number | null;
}

export type ProbeVerdict = { ok: true; durationSeconds: number } | { ok: false; reason: string };

export const REJECT_UNREADABLE =
  'No se pudo leer el video: el archivo está dañado o no es un video';
export const REJECT_CODEC =
  'Formato de video no compatible: usa MP4 (H.264 + AAC) o WebM (VP9/AV1 + Opus)';
export const REJECT_MISMATCH = 'El contenido del archivo no corresponde a su tipo (MP4 o WebM)';

const ACCEPTED: Record<VideoContentType, { container: RegExp; video: RegExp; audio: RegExp }> = {
  'video/mp4': { container: /^MPEG-4$/i, video: /^AVC$/i, audio: /^AAC/i },
  'video/webm': { container: /^WebM$/i, video: /^(VP9|AV1)$/i, audio: /^(Opus|Vorbis)$/i },
};

/** FR-005: tipo real, códecs que el navegador reproduce sin transcodificar y duración ≤ tope. */
export function assessProbe(p: ProbeResult, contentType: string, maxSeconds: number): ProbeVerdict {
  if (!p.videoCodec || p.durationSeconds === null || !(p.durationSeconds > 0)) {
    return { ok: false, reason: REJECT_UNREADABLE };
  }
  const rule = ACCEPTED[contentType as VideoContentType];
  if (!rule || !p.container || !rule.container.test(p.container)) {
    // Un MP4 con extensión .webm (o al revés) no se sirve con el tipo correcto.
    const other = Object.values(ACCEPTED).some((r) => p.container && r.container.test(p.container));
    return { ok: false, reason: other ? REJECT_MISMATCH : REJECT_CODEC };
  }
  if (!rule.video.test(p.videoCodec) || (p.audioCodec !== null && !rule.audio.test(p.audioCodec))) {
    return { ok: false, reason: REJECT_CODEC };
  }
  if (p.durationSeconds > maxSeconds + DURATION_TOLERANCE_SECONDS) {
    return { ok: false, reason: `El video dura más de ${Math.round(maxSeconds / 60)} minutos` };
  }
  return { ok: true, durationSeconds: Math.round(p.durationSeconds * 100) / 100 };
}

/** Claves de los objetos (data-model.md §4). */
export const videoPrefix = (videoId: string) => `videos/${videoId}/`;
export const videoObjectKey = (videoId: string) => `videos/${videoId}/video`;
export const captionsObjectKey = (videoId: string) => `videos/${videoId}/captions.es.vtt`;
