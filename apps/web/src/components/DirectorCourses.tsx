'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatDateTime } from '@/lib/format';
import { STATUS_LABEL } from '@/lib/teacher';
import { DirectorNav } from './DirectorPages';
import { Alert, Button, Field, PageTitle, selectClass, textAreaClass } from './ui';

interface CourseRow {
  id: string;
  slug: string;
  title: string;
  status: string;
  updatedAt: string;
  hasPendingChange: boolean;
  teacher: { id: string; name: string };
}
export interface DirectorCourseDetail {
  id: string;
  slug: string;
  title: string;
  status: string;
  version: number;
  teacher: { id: string; name: string };
}
interface Teacher {
  id: string;
  name: string;
  email: string;
}

const message = (err: unknown) =>
  err instanceof ApiError ? err.message : 'Ocurrió un error inesperado. Inténtalo de nuevo.';

/** Spec 017: todos los cursos para la Dirección (transferir y cambiar el estado). */
export function DirectorCourses() {
  const { authedApi } = useAuth();
  const [items, setItems] = useState<CourseRow[] | null>(null);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(
    (query: string, st: string) => {
      const p = new URLSearchParams({ limit: '50' });
      if (query) p.set('q', query);
      if (st) p.set('status', st);
      authedApi<{ items: CourseRow[] }>(`/api/catalog/director/courses?${p}`)
        .then((r) => setItems(r.items))
        .catch((e: unknown) => setError(message(e)));
    },
    [authedApi],
  );
  useEffect(() => load('', ''), [load]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    load(q.trim(), status);
  };

  return (
    <div>
      <DirectorNav current="/direccion/cursos" />
      <PageTitle>Cursos</PageTitle>
      <form role="search" onSubmit={submit} className="mt-4 flex flex-wrap items-end gap-3">
        <Field
          id="courses-q"
          name="q"
          label="Buscar por título o docente"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <div className="space-y-1">
          <label htmlFor="courses-status" className="block font-medium">
            Estado
          </label>
          <select
            id="courses-status"
            className={selectClass}
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="">Todos</option>
            {Object.entries(STATUS_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </div>
        <Button type="submit">Buscar</Button>
      </form>
      <div className="mt-6">
        {error ? <Alert kind="error">{error}</Alert> : null}
        {items === null ? (
          <p role="status">Cargando cursos…</p>
        ) : items.length === 0 ? (
          <p>No hay cursos que coincidan.</p>
        ) : (
          <ul className="space-y-3" aria-label="Cursos">
            {items.map((c) => (
              <li
                key={c.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-surface p-4"
              >
                <div>
                  <Link href={`/direccion/cursos/${c.id}`} className="font-semibold">
                    {c.title}
                  </Link>
                  <p className="text-sm text-muted">
                    {STATUS_LABEL[c.status] ?? c.status} · {c.teacher.name} · actualizado el{' '}
                    {formatDateTime(c.updatedAt)}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

type StatusAction = 'publish' | 'coming_soon' | 'retire';
const ACTIONS: Record<string, Array<{ action: StatusAction; label: string }>> = {
  coming_soon: [{ action: 'publish', label: 'Publicar' }],
  published: [{ action: 'coming_soon', label: 'Pasar a «Próximamente»' }],
};
const RETIRABLE = new Set(['published', 'coming_soon', 'in_review']);
const DONE: Record<StatusAction, string> = {
  publish: 'Curso publicado: ya se puede comprar.',
  coming_soon: 'El curso se muestra como «Próximamente» y no se vende.',
  retire: 'Curso retirado del catálogo. Quienes lo compraron conservan el acceso.',
};

/** Spec 017 (US5, FR-026, FR-027, FR-041): publicar, «Próximamente» o retirar del catálogo. */
function StatusSection({
  course,
  onDone,
}: {
  course: DirectorCourseDetail;
  onDone(c: DirectorCourseDetail, text: string): void;
}) {
  const { authedApi } = useAuth();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [retiring, setRetiring] = useState(false);
  const [reason, setReason] = useState('');
  const actions = ACTIONS[course.status] ?? [];
  const canRetire = RETIRABLE.has(course.status);
  if (actions.length === 0 && !canRetire) return null;

  const run = async (action: StatusAction) => {
    if (action === 'retire') {
      const r = reason.trim();
      if (r.length < 10 || r.length > 500) {
        setError('Indica el motivo del retiro (entre 10 y 500 caracteres).');
        return;
      }
    }
    setBusy(true);
    setError('');
    try {
      const c = await authedApi<DirectorCourseDetail>(
        `/api/catalog/director/courses/${course.id}/status`,
        {
          method: 'POST',
          json: action === 'retire' ? { action, reason: reason.trim() } : { action },
        },
      );
      setRetiring(false);
      setReason('');
      onDone(c, DONE[action]);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="estado-curso" className="space-y-3">
      <h2 id="estado-curso" className="text-2xl font-bold">
        Estado en el catálogo
      </h2>
      {error ? <Alert kind="error">{error}</Alert> : null}
      <div className="flex flex-wrap gap-3">
        {actions.map((a) => (
          <Button key={a.action} type="button" disabled={busy} onClick={() => void run(a.action)}>
            {a.label}
          </Button>
        ))}
        {canRetire && !retiring ? (
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={() => setRetiring(true)}
          >
            Retirar del catálogo
          </Button>
        ) : null}
      </div>
      {retiring ? (
        <form
          className="space-y-3"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            void run('retire');
          }}
        >
          <div className="space-y-1">
            <label htmlFor="retire-reason" className="block font-medium">
              Motivo del retiro
            </label>
            <p id="retire-hint" className="text-sm text-muted">
              Entre 10 y 500 caracteres. Quienes ya lo compraron conservan el acceso.
            </p>
            <textarea
              id="retire-reason"
              aria-describedby="retire-hint"
              className={`${textAreaClass} min-h-24 w-full`}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
          <div className="flex flex-wrap gap-3">
            <Button type="submit" disabled={busy}>
              Sí, retirar del catálogo
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setRetiring(false);
                setReason('');
                setError('');
              }}
            >
              Cancelar
            </Button>
          </div>
        </form>
      ) : null}
    </section>
  );
}

function Transfer({
  course,
  onDone,
}: {
  course: DirectorCourseDetail;
  onDone(c: DirectorCourseDetail, text: string): void;
}) {
  const { authedApi } = useAuth();
  const [teachers, setTeachers] = useState<Teacher[] | null>(null);
  const [target, setTarget] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    authedApi<{ items: Teacher[] }>('/api/auth/director/teachers?limit=100')
      .then((r) => setTeachers(r.items))
      .catch((e: unknown) => setError(message(e)));
  }, [authedApi]);
  const others = (teachers ?? []).filter((t) => t.id !== course.teacher.id);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!target) {
      setError('Elige el docente que recibirá el curso.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const c = await authedApi<DirectorCourseDetail>(
        `/api/catalog/director/courses/${course.id}/transfer`,
        { method: 'POST', json: { teacherId: target } },
      );
      setTarget('');
      onDone(c, `El curso ahora es de ${c.teacher.name}. Conserva sus alumnos, ventas y videos.`);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="transferir" className="space-y-3">
      <h2 id="transferir" className="text-2xl font-bold">
        Transferir a otro docente
      </h2>
      <p className="text-sm text-muted">
        El temario, los videos, los subtítulos, las inscripciones, las ventas y los certificados se
        quedan con el curso. El docente actual deja de administrarlo.
      </p>
      {error ? <Alert kind="error">{error}</Alert> : null}
      {teachers === null && !error ? (
        <p role="status">Cargando docentes…</p>
      ) : others.length === 0 ? (
        <p>No hay otros docentes a quienes transferirlo.</p>
      ) : (
        <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <label htmlFor="transfer-target" className="block font-medium">
              Docente que lo recibe
            </label>
            <select
              id="transfer-target"
              className={selectClass}
              value={target}
              onChange={(e) => setTarget(e.target.value)}
            >
              <option value="">Elige un docente</option>
              {others.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.email})
                </option>
              ))}
            </select>
          </div>
          <Button type="submit" disabled={busy}>
            Transferir
          </Button>
        </form>
      )}
    </section>
  );
}

/** Spec 017: detalle de un curso para la Dirección (transferir; el estado se agrega en US5). */
export function DirectorCourseAdmin({ id }: { id: string }) {
  const { authedApi } = useAuth();
  const [course, setCourse] = useState<DirectorCourseDetail | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    authedApi<DirectorCourseDetail>(`/api/catalog/director/courses/${encodeURIComponent(id)}`)
      .then(setCourse)
      .catch((e: unknown) => setError(message(e)));
  }, [authedApi, id]);

  return (
    <div>
      <DirectorNav current="/direccion/cursos" />
      <p className="mt-2">
        <Link href="/direccion/cursos">← Volver a los cursos</Link>
      </p>
      {error ? <Alert kind="error">{error}</Alert> : null}
      {!course ? (
        error ? null : (
          <p role="status">Cargando el curso…</p>
        )
      ) : (
        <div className="space-y-8">
          <div>
            <PageTitle>{course.title}</PageTitle>
            <p className="mt-2 text-muted">
              {STATUS_LABEL[course.status] ?? course.status} · Docente:{' '}
              <strong>{course.teacher.name}</strong>
            </p>
          </div>
          {notice ? <Alert kind="ok">{notice}</Alert> : null}
          <StatusSection
            course={course}
            onDone={(c, text) => {
              setCourse(c);
              setNotice(text);
            }}
          />
          <Transfer
            course={course}
            onDone={(c, text) => {
              setCourse(c);
              setNotice(text);
            }}
          />
        </div>
      )}
    </div>
  );
}
