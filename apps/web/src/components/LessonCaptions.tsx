'use client';

import { useCallback, useEffect, useState } from 'react';
import { ApiError } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { Alert, secondaryButtonClass } from './ui';

/** `GET /api/ai-assistant/teacher/courses/{id}/captions` (spec 015, US3). */
export interface CaptionsView {
  lessonId: string;
  status: 'pending' | 'running' | 'ready' | 'failed';
  attempts: number;
  nextAttemptAt: string | null;
  lastError: string | null;
}

type AuthedApi = <T>(path: string, init?: { method?: string; json?: unknown }) => Promise<T>;

/** Estado de subtítulos de las clases de un curso; se refresca cada 15 s mientras alguno está en proceso. */
export function useCourseCaptions(courseId: string, authedApi: AuthedApi) {
  const [byLesson, setByLesson] = useState<Record<string, CaptionsView>>({});
  const load = useCallback(() => {
    authedApi<{ lessons: CaptionsView[] }>(
      `/api/ai-assistant/teacher/courses/${courseId}/captions`,
    ).then(
      (r) => setByLesson(Object.fromEntries(r.lessons.map((l) => [l.lessonId, l]))),
      () => undefined, // sin subtítulos propios (opción Stream) o servicio caído: no se muestra nada
    );
  }, [authedApi, courseId]);
  useEffect(load, [load]);
  const busy = Object.values(byLesson).some(
    (c) => c.status === 'pending' || c.status === 'running',
  );
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [busy, load]);
  return { byLesson, reload: load };
}

const LABEL: Record<CaptionsView['status'], string> = {
  pending: 'Subtítulos: en cola',
  running: 'Subtítulos: generando…',
  ready: 'Subtítulos: listos (el asistente ya puede responder sobre esta clase)',
  failed: 'Subtítulos: no se pudieron generar',
};

export function LessonCaptions({
  courseId,
  lesson,
  view,
  authedApi,
  onChanged,
}: {
  courseId: string;
  lesson: { id: string; title: string };
  view: CaptionsView | undefined;
  authedApi: AuthedApi;
  onChanged: () => void;
}) {
  const [error, setError] = useState('');
  if (!view) return null;
  const retry = async () => {
    setError('');
    try {
      await authedApi(
        `/api/ai-assistant/teacher/courses/${courseId}/lessons/${lesson.id}/captions/retry`,
        { method: 'POST' },
      );
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo reintentar.');
    }
  };
  const detail =
    view.status === 'pending' && view.attempts > 0 && view.nextAttemptAt
      ? ` · intento ${view.attempts + 1}, desde ${formatDateTime(view.nextAttemptAt)}`
      : '';
  return (
    <div className="mt-3 text-sm" data-testid={`subtitulos-${lesson.id}`}>
      <p className={view.status === 'failed' ? 'font-semibold text-danger-ink' : 'text-muted'}>
        {LABEL[view.status]}
        {detail}
      </p>
      {view.status === 'failed' ? (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          {view.lastError ? <span className="text-muted">Motivo: {view.lastError}</span> : null}
          <button
            type="button"
            className={secondaryButtonClass}
            onClick={retry}
            aria-label={`Reintentar subtítulos de «${lesson.title}»`}
          >
            Reintentar subtítulos
          </button>
        </div>
      ) : null}
      {error ? (
        <Alert kind="error" className="mt-2">
          {error}
        </Alert>
      ) : null}
    </div>
  );
}
