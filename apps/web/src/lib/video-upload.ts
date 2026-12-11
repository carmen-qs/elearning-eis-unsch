/**
 * Subida directa del video de una clase al almacenamiento (spec 015, US1). El navegador valida, mide la duración,
 * divide el archivo y sube cada parte con URLs prefirmadas; el servidor solo autoriza y registra el estado.
 */

export const MAX_VIDEO_BYTES = 2_147_483_648;
export const MAX_VIDEO_SECONDS = 3_600;
export const VIDEO_ACCEPT = 'video/mp4,video/webm';
const TYPES = ['video/mp4', 'video/webm'];

/** Lotes de URLs de partes (el servidor acepta hasta 20 por llamada) y partes en paralelo. */
const PART_BATCH = 20;
const CONCURRENCY = 3;
const PART_ATTEMPTS = 4;

export const formatBytes = (n: number) =>
  n >= 1024 ** 3
    ? `${String(Math.round((n / 1024 ** 3) * 10) / 10).replace('.', ',')} GB`
    : `${Math.round(n / 1024 ** 2)} MB`;

/** FR-002: la misma regla que el servidor, para avisar antes de subir nada. */
export function checkVideoFile(
  file: Pick<File, 'type' | 'size'>,
  durationSeconds: number | null,
): string | null {
  if (!TYPES.includes(file.type)) return 'Solo se aceptan videos MP4 o WebM';
  if (file.size > MAX_VIDEO_BYTES) return 'El video supera el máximo de 2 GB';
  if (durationSeconds === null || !(durationSeconds > 0)) {
    return 'No se pudo leer la duración del video: revisa que el archivo no esté dañado';
  }
  if (durationSeconds > MAX_VIDEO_SECONDS) return 'El video supera el máximo de 60 minutos';
  return null;
}

/** Lee la duración con un `<video>` que solo carga los metadatos (nada sale del equipo). */
export function readVideoDuration(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    const done = (v: number | null) => {
      URL.revokeObjectURL(url);
      video.removeAttribute('src');
      resolve(v);
    };
    video.onloadedmetadata = () => done(Number.isFinite(video.duration) ? video.duration : null);
    video.onerror = () => done(null);
    video.src = url;
  });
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

export interface UploadPart {
  partNumber: number;
  etag: string;
}

export interface UploadState {
  uploadId: string;
  status: 'uploading' | 'processing' | 'ready' | 'rejected' | 'cancelled' | 'expired';
  mode: 'single' | 'multipart';
  partSize: number | null;
  partCount: number | null;
  completedParts: UploadPart[];
  rejectionReason?: string | null;
}

/** Las llamadas al catálogo (en la app, con el token de la sesión). */
export interface UploadApi {
  create(body: {
    fileName: string;
    contentType: string;
    sizeBytes: number;
    durationSeconds: number;
  }): Promise<CreatedUpload>;
  parts(
    uploadId: string,
    partNumbers: number[],
  ): Promise<{ parts: Array<{ partNumber: number; url: string }> }>;
  state(uploadId: string): Promise<UploadState>;
  complete(uploadId: string, parts: UploadPart[]): Promise<void>;
  cancel(uploadId: string): Promise<void>;
}

/** PUT al almacenamiento; informa los bytes enviados de esta petición y devuelve el ETag. */
export type PutFn = (
  url: string,
  body: Blob,
  headers: Record<string, string>,
  onProgress: (loaded: number) => void,
  signal?: AbortSignal,
) => Promise<{ etag: string | null }>;

export class UploadCancelled extends Error {
  constructor() {
    super('Subida cancelada');
    this.name = 'UploadCancelled';
  }
}

export interface UploadOptions {
  file: File;
  durationSeconds: number;
  api: UploadApi;
  put: PutFn;
  /** Avance de 0 a 1. */
  onProgress: (fraction: number) => void;
  /** Se llama con el id apenas existe (para reanudar si se cierra la pestaña). */
  onCreated?: (uploadId: string) => void;
  signal?: AbortSignal;
  /** Reanudar una subida multipart del mismo archivo. */
  resumeUploadId?: string;
  retryDelayMs?: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function uploadVideo(o: UploadOptions): Promise<{ uploadId: string }> {
  const { file, api, signal } = o;
  const checkAbort = () => {
    if (signal?.aborted) throw new UploadCancelled();
  };

  let uploadId: string;
  let plan:
    CreatedUpload | { uploadId: string; mode: 'multipart'; partSize: number; partCount: number };
  const done = new Map<number, string>();

  if (o.resumeUploadId) {
    const s = await api.state(o.resumeUploadId);
    if (s.status !== 'uploading' || s.mode !== 'multipart' || !s.partSize || !s.partCount) {
      throw new Error('Esta subida ya no se puede reanudar. Vuelve a subir el video.');
    }
    uploadId = s.uploadId;
    plan = { uploadId, mode: 'multipart', partSize: s.partSize, partCount: s.partCount };
    for (const p of s.completedParts) done.set(p.partNumber, p.etag);
  } else {
    plan = await api.create({
      fileName: file.name,
      contentType: file.type,
      sizeBytes: file.size,
      durationSeconds: o.durationSeconds,
    });
    uploadId = plan.uploadId;
  }
  o.onCreated?.(uploadId);

  try {
    if (plan.mode === 'single') {
      await o.put(
        plan.url,
        file,
        plan.headers,
        (loaded) => o.onProgress(loaded / file.size),
        signal,
      );
      checkAbort();
      o.onProgress(1);
      await api.complete(uploadId, []);
      return { uploadId };
    }

    const { partSize, partCount } = plan;
    const sizeOf = (n: number) => Math.min(partSize, file.size - (n - 1) * partSize);
    let confirmed = [...done.keys()].reduce((a, n) => a + sizeOf(n), 0);
    const inflight = new Map<number, number>();
    const report = () =>
      o.onProgress(
        Math.min(1, (confirmed + [...inflight.values()].reduce((a, b) => a + b, 0)) / file.size),
      );
    report();

    const pending = Array.from({ length: partCount }, (_, i) => i + 1).filter((n) => !done.has(n));
    for (let i = 0; i < pending.length; i += PART_BATCH) {
      checkAbort();
      const batch = pending.slice(i, i + PART_BATCH);
      const { parts } = await api.parts(uploadId, batch);
      const queue = [...parts];
      const worker = async () => {
        for (let next = queue.shift(); next; next = queue.shift()) {
          const { partNumber, url } = next;
          const blob = file.slice((partNumber - 1) * partSize, partNumber * partSize);
          for (let attempt = 1; ; attempt++) {
            checkAbort();
            try {
              const r = await o.put(
                url,
                blob,
                {},
                (loaded) => {
                  inflight.set(partNumber, loaded);
                  report();
                },
                signal,
              );
              if (!r.etag) throw new Error('El almacenamiento no devolvió el ETag de la parte');
              done.set(partNumber, r.etag);
              inflight.delete(partNumber);
              confirmed += sizeOf(partNumber);
              report();
              break;
            } catch (err) {
              inflight.delete(partNumber);
              if (signal?.aborted) throw new UploadCancelled();
              if (attempt >= PART_ATTEMPTS) throw err;
              await sleep((o.retryDelayMs ?? 1_000) * 2 ** (attempt - 1));
            }
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker));
    }
    checkAbort();
    const all = [...done.entries()]
      .sort(([a], [b]) => a - b)
      .map(([partNumber, etag]) => ({ partNumber, etag }));
    await api.complete(uploadId, all);
    o.onProgress(1);
    return { uploadId };
  } catch (err) {
    if (err instanceof UploadCancelled || signal?.aborted) {
      await api.cancel(uploadId).catch(() => undefined);
      throw new UploadCancelled();
    }
    throw err;
  }
}

/** PUT con avance real (fetch no informa el avance de la subida). */
export const xhrPut: PutFn = (url, body, headers, onProgress, signal) =>
  new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300
        ? resolve({ etag: xhr.getResponseHeader('ETag') })
        : reject(new Error(`El almacenamiento respondió ${xhr.status}`));
    xhr.onerror = () => reject(new Error('Se cortó la conexión con el almacenamiento'));
    xhr.onabort = () => reject(new UploadCancelled());
    signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.send(body);
  });

/** Recordar la subida en curso de cada clase (solo en este navegador) para reanudarla. */
export interface ResumeMemo {
  uploadId: string;
  name: string;
  size: number;
  lastModified: number;
}

const memoKey = (lessonId: string) => `eis.video-upload.${lessonId}`;

export function rememberUpload(lessonId: string, memo: ResumeMemo | null): void {
  try {
    if (memo) localStorage.setItem(memoKey(lessonId), JSON.stringify(memo));
    else localStorage.removeItem(memoKey(lessonId));
  } catch {
    // almacenamiento no disponible: se sube de nuevo, sin reanudar
  }
}

export function resumableUpload(lessonId: string, file: File): string | undefined {
  try {
    const raw = localStorage.getItem(memoKey(lessonId));
    const m = raw ? (JSON.parse(raw) as ResumeMemo) : null;
    return m && m.name === file.name && m.size === file.size && m.lastModified === file.lastModified
      ? m.uploadId
      : undefined;
  } catch {
    return undefined;
  }
}
