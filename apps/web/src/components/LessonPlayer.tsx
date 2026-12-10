'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import type { Playback } from '@/lib/purchase';
import { Alert } from './ui';

/** Spec 015: la URL firmada se renueva 60 s antes de vencer, sin cortar el video. */
const RENEW_BEFORE_MS = 60_000;
/** Si el reloj del equipo va adelantado respecto al servidor, no renovar en bucle: como mucho cada 30 s. */
const RENEW_MIN_WAIT_MS = 30_000;
/** Códigos de «la clase no tiene video» (aviso informativo, no error). */
const NO_VIDEO = new Set(['VIDEO_NOT_AVAILABLE', 'VIDEO_PROCESSING']);

export type LoadedPlayback = Playback & { renewed?: boolean };

/**
 * Reproductor de una clase (spec 015): pide la URL firmada de 15 min a progress, la renueva antes de que venza
 * conservando el punto y el estado, conecta hls.js solo para Stream y muestra los subtítulos. Lo usan el alumno
 * (`/aprender`) y la Dirección al revisar un curso (FR-030); el acceso lo decide el servidor.
 */
export function LessonPlayer({
  courseId,
  lessonId,
  lessonTitle,
  videoRef: externalRef,
  onPlayback,
  noAccessHref,
  noVideoAction,
}: {
  courseId: string;
  lessonId: string;
  lessonTitle: string;
  videoRef?: RefObject<HTMLVideoElement | null>;
  onPlayback?: (p: LoadedPlayback | null) => void;
  /** Enlace «Ver cómo obtener acceso» cuando el servidor responde `NO_ACCESS`. */
  noAccessHref?: string;
  /** Acción bajo el aviso «sin video» (p. ej. «Marcar como vista», spec 015 FR-027); recibe el código del servidor. */
  noVideoAction?: (code: string) => ReactNode;
}) {
  const { authedApi } = useAuth();
  const ownRef = useRef<HTMLVideoElement>(null);
  const videoRef = externalRef ?? ownRef;
  const hlsRef = useRef<{ destroy(): void } | null>(null);
  const [playback, setPlayback] = useState<LoadedPlayback | null>(null);
  const [playError, setPlayError] = useState<{
    message: string;
    code: string;
    noAccess: boolean;
    noVideo: boolean;
  } | null>(null);
  const notify = useRef(onPlayback);
  notify.current = onPlayback;
  useEffect(() => notify.current?.(playback), [playback]);

  const requestPlayback = useCallback(
    () =>
      authedApi<Playback>(`/api/progress/playback/courses/${courseId}/lessons/${lessonId}`, {
        method: 'POST',
      }),
    [authedApi, courseId, lessonId],
  );

  // 1) URL firmada de 15 min y posición de retoma
  useEffect(() => {
    let alive = true;
    setPlayback(null);
    setPlayError(null);
    requestPlayback().then(
      (p) => alive && setPlayback(p),
      (err: unknown) => {
        if (!alive) return;
        setPlayError(
          err instanceof ApiError
            ? {
                message: err.message,
                code: err.code,
                noAccess: err.code === 'NO_ACCESS',
                noVideo: NO_VIDEO.has(err.code),
              }
            : {
                message: 'No pudimos preparar la clase.',
                code: '',
                noAccess: false,
                noVideo: false,
              },
        );
      },
    );
    return () => {
      alive = false;
    };
  }, [requestPlayback]);

  // 2) Renovar la URL antes de que venza (el enlace dura poco: copiarlo no sirve)
  useEffect(() => {
    if (!playback) return;
    const wait = Math.max(
      RENEW_MIN_WAIT_MS,
      new Date(playback.expiresAt).getTime() - Date.now() - RENEW_BEFORE_MS,
    );
    const t = setTimeout(() => {
      requestPlayback().then(
        (p) => setPlayback({ ...p, renewed: true }),
        () => undefined, // si falla, el video sigue hasta que venza y el error lo muestra el navegador
      );
    }, wait);
    return () => clearTimeout(t);
  }, [playback, requestPlayback]);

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
  }, [playback, videoRef]);

  if (playError?.noVideo) {
    return (
      <Alert kind="info">
        <p>{playError.message}</p>
        {noVideoAction?.(playError.code)}
      </Alert>
    );
  }
  if (playError) {
    return (
      <Alert kind="error">
        <p>{playError.message}</p>
        {playError.noAccess && noAccessHref ? (
          <Link href={noAccessHref} className="mt-2 inline-block font-semibold">
            Ver cómo obtener acceso
          </Link>
        ) : null}
      </Alert>
    );
  }
  return (
    <div className="overflow-hidden rounded-card bg-black shadow-card ring-1 ring-line">
      <video
        ref={videoRef}
        controls
        playsInline
        preload="metadata"
        // Los subtítulos vienen de otro origen (CloudFront o MinIO) con CORS.
        crossOrigin="anonymous"
        aria-label={`Video de la clase ${lessonTitle}`}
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
  );
}
