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
import { Alert } from './ui';

const HEARTBEAT_MS = 15_000;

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
  const [playback, setPlayback] = useState<Playback | null>(null);
  const [playError, setPlayError] = useState<{ message: string; noAccess: boolean } | null>(null);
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

  // 2) Reproducción (URL firmada de 1 h y posición de retoma)
  useEffect(() => {
    if (!courseId || !lessonId) return;
    let alive = true;
    setPlayback(null);
    setPlayError(null);
    authedApi<Playback>(`/api/progress/playback/courses/${courseId}/lessons/${lessonId}`, {
      method: 'POST',
    }).then(
      (p) => alive && setPlayback(p),
      (err: unknown) => {
        if (!alive) return;
        if (err instanceof ApiError)
          setPlayError({ message: err.message, noAccess: err.code === 'NO_ACCESS' });
        else setPlayError({ message: 'No pudimos preparar la clase.', noAccess: false });
      },
    );
    return () => {
      alive = false;
    };
  }, [courseId, lessonId, authedApi]);

  // 3) Conectar el video (hls.js si hace falta) y retomar
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !playback) return;
    let cancelled = false;
    const resume = () => {
      if (playback.resumePositionSeconds > 0) video.currentTime = playback.resumePositionSeconds;
    };
    (async () => {
      if (playback.url.includes('.m3u8') && !video.canPlayType('application/vnd.apple.mpegurl')) {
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

  return (
    <div>
      <nav aria-label="Ruta de navegación" className="text-sm">
        <Link href="/mis-cursos">Mis cursos</Link> <span aria-hidden="true">/</span>{' '}
        <Link href={`/cursos/${encodeURIComponent(slug)}`}>{data.course.title}</Link>
      </nav>
      <h1 className="mt-2 text-2xl font-bold tracking-tight">
        {lesson?.title ?? data.course.title}
      </h1>
      <p className="mt-1 text-sm text-[var(--muted)]">
        {data.progress ? `${data.progress.progressPct} % del curso completado` : ''}
        {data.progress?.courseCompleted
          ? ' · ¡Curso terminado! Tu certificado se emite automáticamente.'
          : ''}
      </p>

      <div className="mt-4 grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="space-y-4">
          {playError ? (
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
            <div className="overflow-hidden rounded-lg bg-black">
              <video
                ref={videoRef}
                controls
                playsInline
                preload="metadata"
                aria-label={`Video de la clase ${lesson?.title ?? ''}`}
                className="aspect-video w-full"
                data-testid="player"
              />
            </div>
          )}
          {playback?.completed ? (
            <p className="text-sm font-semibold text-[var(--ok)]">Ya completaste esta clase.</p>
          ) : null}
          <AssistantPanel lessonId={lessonId} onSeek={seek} />
        </div>

        <aside
          aria-label="Temario del curso"
          className="h-fit rounded-lg border border-[var(--line)] bg-white p-3"
        >
          <h2 className="text-lg font-bold">Temario</h2>
          <div className="mt-2 space-y-3">
            {data.course.sections.map((s) => (
              <section key={s.id} aria-label={s.title}>
                <h3 className="font-semibold">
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
                        className={`flex min-h-11 w-full items-center justify-between gap-2 rounded px-2 text-left hover:bg-slate-100 ${l.id === lessonId ? 'bg-[var(--brand-soft)] font-semibold' : ''}`}
                      >
                        <span>
                          <span aria-hidden="true">{done.get(l.id) ? '✓ ' : '○ '}</span>
                          <span className="sr-only">
                            {done.get(l.id) ? 'Completada: ' : 'Pendiente: '}
                          </span>
                          {l.title}
                        </span>
                        <span className="text-sm text-[var(--muted)]">
                          {formatClock(l.durationSeconds)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ol>
              </section>
            ))}
          </div>
          <p className="mt-3 text-sm text-[var(--muted)]">
            Duración total: {formatDuration(data.course.durationSeconds)}
          </p>
        </aside>
      </div>
    </div>
  );
}
