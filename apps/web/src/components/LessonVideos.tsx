'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '@/lib/api';
import { formatDuration } from '@/lib/format';
import {
  UploadCancelled,
  VIDEO_ACCEPT,
  checkVideoFile,
  formatBytes,
  readVideoDuration,
  rememberUpload,
  resumableUpload,
  uploadVideo,
  xhrPut,
  type CreatedUpload,
  type UploadApi,
  type UploadState,
} from '@/lib/video-upload';
import { Alert, secondaryButtonClass } from './ui';

/** Lo que devuelve `GET /teacher/courses/{id}/videos` (contracts/catalog-video-upload.md). */
export interface LessonVideoView {
  lessonId: string;
  video: { status: 'none' | 'ready'; durationSeconds: number | null; readyAt: string | null };
  pending: { uploadId: string; status: 'uploading' | 'processing' } | null;
  lastRejection: { reason: string; at: string } | null;
}

type AuthedApi = <T>(path: string, init?: { method?: string; json?: unknown }) => Promise<T>;

const errorText = (err: unknown) =>
  err instanceof ApiError || err instanceof Error ? err.message : 'No se pudo subir el video.';

interface RowProps {
  courseId: string;
  lesson: { id: string; title: string };
  view: LessonVideoView | undefined;
  authedApi: AuthedApi;
  onChanged: () => void;
  /** Enlace a la clase como la ve el alumno (solo cursos publicados). */
  viewHref?: string | undefined;
  /** Extra por clase (p. ej. el estado de los subtítulos). */
  children?: React.ReactNode;
}

function LessonVideoRow({
  courseId,
  lesson,
  view,
  authedApi,
  onChanged,
  viewHref,
  children,
}: RowProps) {
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const abort = useRef<AbortController | null>(null);
  const inputId = `video-${lesson.id}`;
  const base = `/api/catalog/teacher/courses/${courseId}/lessons/${lesson.id}/video`;

  const api: UploadApi = {
    create: (body) => authedApi<CreatedUpload>(`${base}/uploads`, { method: 'POST', json: body }),
    parts: (id, partNumbers) =>
      authedApi(`${base}/uploads/${id}/parts`, { method: 'POST', json: { partNumbers } }),
    state: (id) => authedApi<UploadState>(`${base}/uploads/${id}`),
    complete: async (id, parts) => {
      await authedApi(`${base}/uploads/${id}/complete`, { method: 'POST', json: { parts } });
    },
    cancel: async (id) => {
      await authedApi(`${base}/uploads/${id}`, { method: 'DELETE' });
    },
  };

  const choose = async (file: File | undefined) => {
    if (!file) return;
    setError('');
    setInfo('');
    // Tipo y tamaño primero: un archivo que no es video ni se abre.
    const early = checkVideoFile(file, 1);
    if (early) {
      setError(early);
      return;
    }
    const duration = await readVideoDuration(file);
    const problem = checkVideoFile(file, duration);
    if (problem) {
      setError(problem);
      return;
    }
    const ctrl = new AbortController();
    abort.current = ctrl;
    setProgress(0);
    const resume = resumableUpload(lesson.id, file);
    const run = (resumeUploadId: string | undefined) =>
      uploadVideo({
        file,
        durationSeconds: duration!,
        api,
        put: xhrPut,
        signal: ctrl.signal,
        onProgress: setProgress,
        onCreated: (uploadId) =>
          rememberUpload(lesson.id, {
            uploadId,
            name: file.name,
            size: file.size,
            lastModified: file.lastModified,
          }),
        ...(resumeUploadId ? { resumeUploadId } : {}),
      });
    try {
      try {
        await run(resume);
      } catch (err) {
        // La subida guardada ya no sirve (venció o se reemplazó): se empieza de nuevo.
        if (!resume || err instanceof UploadCancelled) throw err;
        await run(undefined);
      }
      rememberUpload(lesson.id, null);
      setInfo('Video subido. Lo estamos revisando; en unos segundos estará listo.');
    } catch (err) {
      if (err instanceof UploadCancelled) {
        rememberUpload(lesson.id, null);
        setInfo('Subida cancelada.');
      } else {
        setError(`${errorText(err)} Puedes volver a elegir el mismo archivo para continuar.`);
      }
    } finally {
      abort.current = null;
      setProgress(null);
      onChanged();
    }
  };

  const remove = async () => {
    setError('');
    try {
      await authedApi(base, { method: 'DELETE' });
      setInfo('Video quitado de la clase.');
      onChanged();
    } catch (err) {
      setError(errorText(err));
    }
  };

  const uploading = progress !== null;
  const status = uploading
    ? `Subiendo… ${Math.floor(progress * 100)} %`
    : view?.pending?.status === 'processing'
      ? 'Procesando el video…'
      : view?.video.status === 'ready'
        ? `Listo${view.video.durationSeconds ? ` · ${formatDuration(Math.round(view.video.durationSeconds))}` : ''}`
        : 'Sin video';

  return (
    <li className="rounded-card border border-line bg-surface p-4 shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold">{lesson.title}</p>
          <p className="text-sm text-muted" data-testid={`estado-video-${lesson.id}`}>
            {status}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {uploading ? (
            <button
              type="button"
              className={secondaryButtonClass}
              onClick={() => abort.current?.abort()}
              aria-label={`Cancelar la subida de «${lesson.title}»`}
            >
              Cancelar
            </button>
          ) : (
            <>
              <label htmlFor={inputId} className={`${secondaryButtonClass} cursor-pointer`}>
                {view?.video.status === 'ready' ? 'Reemplazar video' : 'Subir video'}
                <span className="sr-only"> de «{lesson.title}»</span>
              </label>
              <input
                id={inputId}
                type="file"
                accept={VIDEO_ACCEPT}
                className="sr-only"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  void choose(f);
                }}
              />
              {view?.video.status === 'ready' && viewHref ? (
                <Link href={viewHref} className={secondaryButtonClass}>
                  Ver clase<span className="sr-only"> «{lesson.title}»</span>
                </Link>
              ) : null}
              {view?.video.status === 'ready' ? (
                <button
                  type="button"
                  className={secondaryButtonClass}
                  onClick={remove}
                  aria-label={`Quitar el video de «${lesson.title}»`}
                >
                  Quitar
                </button>
              ) : null}
            </>
          )}
        </div>
      </div>
      {uploading ? (
        <div
          role="progressbar"
          aria-label={`Avance de la subida de «${lesson.title}»`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.floor(progress * 100)}
          className="mt-3 h-2 w-full overflow-hidden rounded-full bg-surface-2"
        >
          <div
            className="h-full bg-progress transition-[width]"
            style={{ width: `${progress * 100}%` }}
          />
        </div>
      ) : null}
      {view?.lastRejection && !uploading ? (
        <Alert kind="error" className="mt-3">
          El último video se rechazó: {view.lastRejection.reason}
        </Alert>
      ) : null}
      {error ? (
        <Alert kind="error" className="mt-3">
          {error}
        </Alert>
      ) : null}
      {info ? (
        <Alert kind="info" className="mt-3">
          {info}
        </Alert>
      ) : null}
      {children}
    </li>
  );
}

/**
 * Videos de las clases (spec 015, US1): subida directa con avance, cancelación, reanudación y estado por clase.
 * Mientras algún video se procesa, el estado se refresca cada 5 s.
 */
export function LessonVideos({
  courseId,
  lessons,
  authedApi,
  extra,
  viewHref,
}: {
  courseId: string;
  lessons: Array<{ id: string; title: string }>;
  authedApi: AuthedApi;
  /** Spec 015 (US2): ver la clase desde el panel, sin inscribirse. */
  viewHref?: (lessonId: string) => string | undefined;
  extra?: (lessonId: string, view: LessonVideoView | undefined) => React.ReactNode;
}) {
  const [views, setViews] = useState<Record<string, LessonVideoView>>({});
  const [loadError, setLoadError] = useState('');

  const load = useCallback(() => {
    authedApi<{ lessons: LessonVideoView[] }>(
      `/api/catalog/teacher/courses/${courseId}/videos`,
    ).then(
      (r) => {
        setLoadError('');
        setViews(Object.fromEntries(r.lessons.map((l) => [l.lessonId, l])));
      },
      (e: unknown) => setLoadError(errorText(e)),
    );
  }, [authedApi, courseId]);
  useEffect(load, [load]);

  const processing = Object.values(views).some((v) => v.pending?.status === 'processing');
  useEffect(() => {
    if (!processing) return;
    const t = setInterval(load, 5_000);
    return () => clearInterval(t);
  }, [processing, load]);

  return (
    <section aria-labelledby="videos">
      <h2 id="videos" className="text-2xl font-bold">
        Videos de las clases
      </h2>
      <p className="mt-1 text-sm text-muted">
        MP4 (H.264 + AAC) o WebM (VP9 + Opus), hasta {formatBytes(2_147_483_648)} y 60 minutos por
        clase. El video va directo al almacenamiento; si se corta la conexión, vuelve a elegir el
        mismo archivo y la subida continúa. Guarda el temario antes de subir videos a clases nuevas.
      </p>
      {loadError ? (
        <Alert kind="error" className="mt-3">
          {loadError}
        </Alert>
      ) : null}
      <ul className="mt-4 space-y-3">
        {lessons.map((l) => (
          <LessonVideoRow
            key={l.id}
            courseId={courseId}
            lesson={l}
            view={views[l.id]}
            authedApi={authedApi}
            onChanged={load}
            viewHref={viewHref?.(l.id)}
          >
            {extra?.(l.id, views[l.id])}
          </LessonVideoRow>
        ))}
      </ul>
      {lessons.length === 0 ? <p className="mt-2">Primero arma el temario.</p> : null}
    </section>
  );
}
