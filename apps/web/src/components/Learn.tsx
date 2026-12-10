'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatClock, formatDuration } from '@/lib/format';
import type { CourseProgress, Playback } from '@/lib/purchase';
import type { CourseDetail } from '@/lib/types';
import { AssistantPanel } from './AssistantPanel';
import { Alert, ProgressBar, cardClass } from './ui';

const HEARTBEAT_MS = 15_000;
/** Spec 015: la URL firmada se renueva 60 s antes de vencer, sin cortar el video. */
const RENEW_BEFORE_MS = 60_000;
/** Si el reloj del equipo va adelantado respecto al servidor, no renovar en bucle: como mucho cada 30 s. */
const RENEW_MIN_WAIT_MS = 30_000;
/** Códigos de «la clase no tiene video» (aviso informativo, no error). */
const NO_VIDEO = new Set(['VIDEO_NOT_AVAILABLE', 'VIDEO_PROCESSING']);

type LoadedPlayback = Playback & { renewed?: boolean };

interface Loaded {
  course: CourseDetail;
  progress: CourseProgress | null;
}

export function Learn({ slug }: { slug: string }) {
  const { authedApi } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string>('');
  const [playback, setPlayback] = useState<LoadedPlayback | null>(null);
  const [playError, setPlayError] = useState<{
    message: string;
    noAccess: boolean;
    noVideo: boolean;
  } | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<{ destroy(): void } | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const lessons = data?.course.sections.flatMap((s) => s.lessons) ?? [];
  const lessonId = params.get('clase') ?? lessons[0]?.id ?? null;
  const lesson = lessons.find((l) => l.id === lessonId) ?? null;
  const courseId = data?.course.id;

  // 1) Curso (público) y progreso (autenticado)
  const loadProgress = useCallback(
    async (id: string) =>
      authedApi<CourseProgress>(`/api/progress/progress/courses/${id}`).catch(() => null),
    [authedApi],
  );
  useEffect(() => {
    let alive = true;
    api<CourseDetail>(`/api/catalog/courses/${encodeURIComponent(slug)}`).then(
      async (course) => {
        const progress = await loadProgress(course.id);
        if (alive) setData({ course, progress });
      },
      (err: unknown) =>
        alive && setError(err instanceof ApiError ? err.message : 'No pudimos cargar el curso.'),
    );
    return () => {
      alive = false;
    };
  }, [slug, loadProgress]);

  // 2) Reproducción (URL firmada de 15 min y posición de retoma)
  const requestPlayback = useCallback(
    (id: string, lesson: string) =>
      authedApi<Playback>(`/api/progress/playback/courses/${id}/lessons/${lesson}`, {
        method: 'POST',
      }),
    [authedApi],
  );
  useEffect(() => {
    if (!courseId || !lessonId) return;
    let alive = true;
    setPlayback(null);
    setPlayError(null);
    requestPlayback(courseId, lessonId).then(
      (p) => alive && setPlayback(p),
      (err: unknown) => {
        if (!alive) return;
        if (err instanceof ApiError)
          setPlayError({
            message: err.message,
            noAccess: err.code === 'NO_ACCESS',
            noVideo: NO_VIDEO.has(err.code),
          });
        else
          setPlayError({
            message: 'No pudimos preparar la clase.',
            noAccess: false,
            noVideo: false,
          });
      },
    );
    return () => {
      alive = false;
    };
  }, [courseId, lessonId, requestPlayback]);

  // 2b) Renovar la URL antes de que venza (el enlace dura poco: copiarlo no sirve)
  useEffect(() => {
    if (!playback || !courseId || !lessonId) return;
    const wait = Math.max(
      RENEW_MIN_WAIT_MS,
      new Date(playback.expiresAt).getTime() - Date.now() - RENEW_BEFORE_MS,
    );
    const t = setTimeout(() => {
      requestPlayback(courseId, lessonId).then(
        (p) => setPlayback({ ...p, renewed: true }),
        () => undefined, // si falla, el video sigue hasta que venza y el error lo muestra el navegador
      );
    }, wait);
    return () => clearTimeout(t);
  }, [playback, courseId, lessonId, requestPlayback]);

  // 3) Conectar el video (hls.js si hace falta) y retomar
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !playback) return;
    let cancelled = false;
    // Al renovar se conserva el punto y si se estaba reproduciendo.
    const at = playback.renewed ? video.currentTime : playback.resumePositionSeconds;
    const wasPlaying = playback.renewed && !video.paused;
    const resume = () => {
      if (at > 0) video.currentTime = at;
      if (wasPlaying) void video.play().catch(() => undefined);
    };
    (async () => {
      if (playback.kind === 'file') {
        video.src = playback.url;
      } else if (!video.canPlayType('application/vnd.apple.mpegurl')) {
        const { default: Hls } = await import('hls.js');
        if (cancelled) return;
        if (Hls.isSupported()) {
          const hls = new Hls();
          hls.loadSource(playback.url);
          hls.attachMedia(video);
          hlsRef.current = hls;
        }
      } else {
        video.src = playback.url;
      }
      resume();
    })();
    video.addEventListener('loadedmetadata', resume, { once: true });
    return () => {
      cancelled = true;
      hlsRef.current?.destroy();
      hlsRef.current = null;
      video.removeEventListener('loadedmetadata', resume);
    };
  }, [playback]);

  // 4) Latidos: cada 15 s mientras se reproduce, al pausar y al terminar (DA-005)
  const heartbeat = useCallback(() => {
    const video = videoRef.current;
    if (!video || !courseId || !lessonId) return;
    void authedApi('/api/progress/progress/heartbeat', {
      method: 'POST',
      json: { courseId, lessonId, positionSeconds: Math.floor(video.currentTime) },
      keepalive: true,
    }).then(
      () =>
        loadProgress(courseId).then(
          (progress) => progress && setData((d) => (d ? { ...d, progress } : d)),
        ),
      () => undefined,
    );
  }, [authedApi, courseId, lessonId, loadProgress]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const start = () => {
      if (timer.current) clearInterval(timer.current);
      timer.current = setInterval(heartbeat, HEARTBEAT_MS);
    };
    const stop = () => {
      if (timer.current) clearInterval(timer.current);
      timer.current = null;
      heartbeat();
    };
    video.addEventListener('play', start);
    video.addEventListener('pause', stop);
    video.addEventListener('ended', stop);
    return () => {
      video.removeEventListener('play', start);
      video.removeEventListener('pause', stop);
      video.removeEventListener('ended', stop);
      if (timer.current) clearInterval(timer.current);
      timer.current = null;
    };
  }, [heartbeat, playback]);

  const seek = useCallback((seconds: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = seconds;
    void video.play().catch(() => undefined);
  }, []);

  if (error) return <Alert kind="error">{error}</Alert>;
  if (!data) {
    return (
      <div role="status" aria-label="Cargando el curso">
        <div className="skeleton h-8 w-1/2" aria-hidden="true" />
        <div className="skeleton mt-4 h-72 w-full" aria-hidden="true" />
        <span className="sr-only">Cargando el curso…</span>
      </div>
    );
  }
  const done = new Map(data.progress?.lessons.map((l) => [l.lessonId, l.completed]));

  const pct = data.progress?.progressPct ?? null;

  return (
    <div>
      <nav aria-label="Ruta de navegación" className="text-sm text-muted">
        <Link href="/mis-cursos">Mis cursos</Link> <span aria-hidden="true">/</span>{' '}
        <Link href={`/cursos/${encodeURIComponent(slug)}`}>{data.course.title}</Link>
      </nav>
      <header className="mt-3 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="etiqueta text-link">{data.course.title}</p>
          <h1 className="mt-1 text-3xl leading-tight tracking-tight sm:text-4xl">
            {lesson?.title ?? data.course.title}
          </h1>
        </div>
        {pct !== null ? (
          <div className="w-full lg:w-80">
            <p className="mb-1.5 flex justify-between text-sm">
              <span className="text-muted">{`${pct} % del curso completado`}</span>
              {data.progress?.courseCompleted ? (
                <span className="font-semibold text-success">¡Curso terminado!</span>
              ) : null}
            </p>
            <ProgressBar value={pct} label="Avance del curso" />
            {data.progress?.courseCompleted ? (
              <p className="mt-1.5 text-sm text-muted">Tu certificado se emite automáticamente.</p>
            ) : null}
          </div>
        ) : null}
      </header>

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="space-y-3 lg:col-start-1 lg:row-start-1">
          {playError?.noVideo ? (
            <Alert kind="info">
              <p>{playError.message}</p>
            </Alert>
          ) : playError ? (
            <Alert kind="error">
              <p>{playError.message}</p>
              {playError.noAccess ? (
                <Link
                  href={`/cursos/${encodeURIComponent(slug)}`}
                  className="mt-2 inline-block font-semibold"
                >
                  Ver cómo obtener acceso
                </Link>
              ) : null}
            </Alert>
          ) : (
            <div className="overflow-hidden rounded-card bg-black shadow-card ring-1 ring-line">
              <video
                ref={videoRef}
                controls
                playsInline
                preload="metadata"
                // Los subtítulos vienen de otro origen (CloudFront o MinIO) con CORS.
                crossOrigin="anonymous"
                aria-label={`Video de la clase ${lesson?.title ?? ''}`}
                className="aspect-video w-full"
                data-testid="player"
              >
                {playback?.captionsUrl ? (
                  <track
                    key={playback.captionsUrl}
                    kind="subtitles"
                    srcLang="es"
                    label="Español"
                    src={playback.captionsUrl}
                  />
                ) : null}
              </video>
            </div>
          )}
          {playback?.completed ? (
            <p className="text-sm font-semibold text-success">Ya completaste esta clase.</p>
          ) : null}
        </div>

        {/* Asistente a la derecha en escritorio (DA-007); en móvil va tras el video como hoja inferior. */}
        <div className="lg:sticky lg:top-24 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-start">
          <AssistantPanel lessonId={lessonId} onSeek={seek} />
        </div>

        <aside
          aria-label="Temario del curso"
          className={`${cardClass} h-fit p-5 lg:col-start-1 lg:row-start-2`}
        >
          <h2 className="text-2xl">Temario</h2>
          <div className="mt-2 space-y-3">
            {data.course.sections.map((s) => (
              <section key={s.id} aria-label={s.title}>
                <h3 className="font-heading text-lg font-semibold">
                  {s.position}. {s.title}
                </h3>
                <ol className="mt-1 space-y-1">
                  {s.lessons.map((l) => (
                    <li key={l.id}>
                      <button
                        type="button"
                        onClick={() =>
                          router.replace(`/aprender/${encodeURIComponent(slug)}?clase=${l.id}`)
                        }
                        aria-current={l.id === lessonId ? 'true' : undefined}
                        className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-btn px-3 text-left hover:bg-surface-2 ${l.id === lessonId ? 'bg-primary-soft font-semibold text-link' : ''}`}
                      >
                        <span>
                          <span aria-hidden="true">{done.get(l.id) ? '✓ ' : '○ '}</span>
                          <span className="sr-only">
                            {done.get(l.id) ? 'Completada: ' : 'Pendiente: '}
                          </span>
                          {l.title}
                        </span>
                        <span className="text-sm text-muted">{formatClock(l.durationSeconds)}</span>
                      </button>
                    </li>
                  ))}
                </ol>
              </section>
            ))}
          </div>
          <p className="mt-3 text-sm text-muted">
            Duración total: {formatDuration(data.course.durationSeconds)}
          </p>
        </aside>
      </div>
    </div>
  );
}
