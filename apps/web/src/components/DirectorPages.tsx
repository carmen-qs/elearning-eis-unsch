'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatDateTime, formatPrice } from '@/lib/format';
import { localInputToIso, STATUS_LABEL } from '@/lib/teacher';
import type { Category, CourseDiff, Review } from '@/lib/types';
import { Alert, Button, Field, PageTitle, secondaryButtonClass } from './ui';
import { LessonPlayer } from './LessonPlayer';

const message = (err: unknown) =>
  err instanceof ApiError ? err.message : 'Ocurrió un error inesperado. Inténtalo de nuevo.';
const select =
  'block min-h-11 w-full rounded-btn border border-field bg-surface px-3 py-2 text-base';

type Load<T> = { s: 'loading' } | { s: 'ok'; data: T } | { s: 'error'; m: string };
function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<Load<T>>({ s: 'loading' });
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    setState({ s: 'loading' });
    fn().then(
      (data) => alive && setState({ s: 'ok', data }),
      (e: unknown) => alive && setState({ s: 'error', m: message(e) }),
    );
    return () => {
      alive = false;
    };
  }, [n, ...deps]);
  return { state, reload: () => setN((x) => x + 1) };
}

function Section({ title, id, children }: { title: string; id: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="space-y-3">
      <h2 id={id} className="text-2xl font-bold">
        {title}
      </h2>
      {children}
    </section>
  );
}
function Loading({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label}>
      <div className="skeleton h-20 w-full" aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </div>
  );
}
function Failure({ m, retry }: { m: string; retry: () => void }) {
  return (
    <Alert kind="error">
      <p>{m}</p>
      <button type="button" className="mt-2 font-semibold underline" onClick={retry}>
        Reintentar
      </button>
    </Alert>
  );
}

const SUBNAV = [
  ['/direccion', 'Métricas'],
  ['/direccion/revision', 'Revisión de cursos'],
  ['/direccion/cursos', 'Cursos'],
  ['/direccion/docentes', 'Docentes'],
  ['/direccion/categorias', 'Categorías'],
  ['/direccion/cupones', 'Cupones'],
  ['/direccion/resenas', 'Reseñas'],
  ['/direccion/seguridad', 'Seguridad'],
  ['/direccion/reclamaciones', 'Reclamaciones'],
] as const;

export function DirectorNav({ current }: { current: string }) {
  return (
    <nav aria-label="Secciones de la Dirección" className="mb-6 flex flex-wrap gap-2">
      {SUBNAV.map(([href, label]) => (
        <Link
          key={href}
          href={href}
          aria-current={href === current ? 'page' : undefined}
          className={`inline-flex min-h-11 items-center rounded-btn border px-3 py-2 font-medium no-underline ${href === current ? 'border-primary bg-primary !text-on-primary' : 'border-line bg-surface'}`}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}

interface AuthMetrics {
  users: {
    total: number;
    verified: number;
    byRole: { student: number; teacher: number; director: number };
  };
  activeUsers: { last24h: number; last7d: number };
  openSessions: number;
}
interface PurchaseMetrics {
  enrollments: { total: number; last7d: number; paid: number; free: number };
  payments: { paid: number; pending: number; rejected: number };
  revenueCents: number;
  activeCoupons: number;
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-card border border-line bg-surface shadow-card p-3">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="text-2xl font-bold">{value}</dd>
    </div>
  );
}

export function DirectorMetrics() {
  const { authedApi } = useAuth();
  const users = useLoad(() => authedApi<AuthMetrics>('/api/auth/admin/metrics'), []);
  const sales = useLoad(() => authedApi<PurchaseMetrics>('/api/purchase/admin/metrics'), []);
  const top = useLoad(
    () =>
      authedApi<{
        windowDays: number;
        items: Array<{
          courseId: string;
          slug: string | null;
          title: string | null;
          learners: number;
          enrolled: number;
        }>;
      }>('/api/progress/admin/top-courses'),
    [],
  );
  const faq = useLoad(
    () =>
      authedApi<{
        windowDays: number;
        items: Array<{ lessonId: string; question: string; count: number; students: number }>;
      }>('/api/ai-assistant/admin/frequent-questions'),
    [],
  );
  return (
    <div className="space-y-8">
      <PageTitle>Panel de la Dirección</PageTitle>
      <DirectorNav current="/direccion" />
      <Section title="Usuarios" id="usuarios">
        {users.state.s === 'loading' ? (
          <Loading label="Cargando usuarios" />
        ) : users.state.s === 'error' ? (
          <Failure m={users.state.m} retry={users.reload} />
        ) : (
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Cuentas" value={users.state.data.users.total} />
            <Stat label="Activos en 24 h" value={users.state.data.activeUsers.last24h} />
            <Stat label="Activos en 7 días" value={users.state.data.activeUsers.last7d} />
            <Stat label="Sesiones abiertas" value={users.state.data.openSessions} />
            <Stat label="Estudiantes" value={users.state.data.users.byRole.student} />
            <Stat label="Docentes" value={users.state.data.users.byRole.teacher} />
            <Stat label="Dirección" value={users.state.data.users.byRole.director} />
            <Stat label="Correo verificado" value={users.state.data.users.verified} />
          </dl>
        )}
      </Section>
      <Section title="Inscripciones e ingresos" id="ventas">
        {sales.state.s === 'loading' ? (
          <Loading label="Cargando inscripciones" />
        ) : sales.state.s === 'error' ? (
          <Failure m={sales.state.m} retry={sales.reload} />
        ) : (
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Inscripciones" value={sales.state.data.enrollments.total} />
            <Stat label="Últimos 7 días" value={sales.state.data.enrollments.last7d} />
            <Stat label="De pago" value={sales.state.data.enrollments.paid} />
            <Stat label="Gratuitas" value={sales.state.data.enrollments.free} />
            <Stat label="Pagos confirmados" value={sales.state.data.payments.paid} />
            <Stat label="Pagos rechazados" value={sales.state.data.payments.rejected} />
            <Stat label="Ingresos" value={formatPrice(sales.state.data.revenueCents)} />
            <Stat label="Cupones activos" value={sales.state.data.activeCoupons} />
          </dl>
        )}
      </Section>
      <Section title="Cursos más activos (30 días)" id="top">
        {top.state.s === 'loading' ? (
          <Loading label="Cargando cursos" />
        ) : top.state.s === 'error' ? (
          <Failure m={top.state.m} retry={top.reload} />
        ) : top.state.data.items.length === 0 ? (
          <p>Todavía no hay actividad de estudiantes.</p>
        ) : (
          <table className="w-full rounded-card border border-line bg-surface shadow-card text-left">
            <caption className="sr-only">Cursos con más estudiantes activos</caption>
            <thead className="bg-surface-2">
              <tr>
                <th scope="col" className="p-2">
                  Curso
                </th>
                <th scope="col" className="p-2">
                  Estudiantes activos
                </th>
                <th scope="col" className="p-2">
                  Inscritos
                </th>
              </tr>
            </thead>
            <tbody>
              {top.state.data.items.map((c) => (
                <tr key={c.courseId} className="border-t border-line">
                  <th scope="row" className="p-2 font-normal">
                    {c.slug ? (
                      <Link href={`/cursos/${c.slug}`}>{c.title ?? c.slug}</Link>
                    ) : (
                      (c.title ?? 'Curso')
                    )}
                  </th>
                  <td className="p-2">{c.learners}</td>
                  <td className="p-2">{c.enrolled}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>
      <Section title="Preguntas frecuentes al asistente" id="faq">
        {faq.state.s === 'loading' ? (
          <Loading label="Cargando preguntas" />
        ) : faq.state.s === 'error' ? (
          <Failure m={faq.state.m} retry={faq.reload} />
        ) : faq.state.data.items.length === 0 ? (
          <p>Aún no hay preguntas repetidas por varios estudiantes.</p>
        ) : (
          <ol className="space-y-2">
            {faq.state.data.items.map((q) => (
              <li
                key={`${q.lessonId}-${q.question}`}
                className="rounded-card border border-line bg-surface shadow-card p-3"
              >
                <p className="font-semibold">{q.question}</p>
                <p className="text-sm text-muted">
                  {q.students} estudiantes · {q.count} veces
                </p>
              </li>
            ))}
          </ol>
        )}
      </Section>
    </div>
  );
}

interface Submission {
  id: string;
  courseId: string;
  courseTitle: string;
  teacherName: string;
  kind: 'initial' | 'change';
  status: string;
  submittedAt: string;
  /** Spec 017: el cambio trae una versión completa del curso. */
  hasDraftChanges?: boolean;
}

const FIELD_LABEL: Record<string, string> = {
  title: 'Título',
  description: 'Descripción',
  category: 'Categoría',
  modality: 'Modalidad',
  priceCents: 'Precio',
  accessStart: 'Inicio del acceso',
  accessEnd: 'Fin del acceso',
  minProgressPct: 'Avance mínimo para certificar',
};

function showValue(field: string, v: unknown): string {
  if (v === null || v === undefined || v === '') return '(vacío)';
  if (field === 'priceCents') return formatPrice(v as number);
  if (field === 'modality') return v === 'paid' ? 'De pago' : 'Gratuito por tiempo limitado';
  if (field === 'accessStart' || field === 'accessEnd') return formatDateTime(String(v));
  if (field === 'minProgressPct') return `${String(v)} %`;
  return String(v);
}

/**
 * Spec 017 (FR-036): qué cambia la versión enviada respecto de lo publicado, con los videos nuevos para verlos antes
 * de decidir (progress entrega a la Dirección la versión en borrador).
 */
function SubmissionDiff({ diff, courseId }: { diff: CourseDiff; courseId: string }) {
  const [watching, setWatching] = useState<string | null>(null);
  const { lessons, sections } = diff;
  const current = lessons.videoChanged.find((v) => v.lessonId === watching) ?? null;
  const list = (title: string, items: string[]) =>
    items.length > 0 ? (
      <div>
        <h4 className="font-semibold">{title}</h4>
        <ul className="list-disc pl-6">
          {items.map((t, i) => (
            <li key={i}>{t}</li>
          ))}
        </ul>
      </div>
    ) : null;
  return (
    <section aria-label="Cambios propuestos" className="space-y-3 rounded-btn bg-surface-2 p-3">
      <h4 className="text-lg font-bold">Cambios propuestos</h4>
      {!diff.hasChanges ? <p>La versión enviada no cambia nada de lo publicado.</p> : null}
      {diff.fields.length > 0 ? (
        <dl className="space-y-2">
          {diff.fields.map((f) => (
            <div key={f.field}>
              <dt className="font-semibold">{FIELD_LABEL[f.field] ?? f.field}</dt>
              <dd className="whitespace-pre-line">
                <span className="text-muted">Antes:</span> {showValue(f.field, f.before)}
                <br />
                <span className="text-muted">Ahora:</span> {showValue(f.field, f.after)}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {list(
        'Secciones nuevas',
        sections.added.map((x) => x.title),
      )}
      {list(
        'Secciones quitadas',
        sections.removed.map((x) => x.title),
      )}
      {list(
        'Secciones renombradas',
        sections.renamed.map((x) => `«${x.before}» → «${x.after}»`),
      )}
      {list(
        'Clases nuevas',
        lessons.added.map((x) => x.title),
      )}
      {list(
        'Clases quitadas',
        lessons.removed.map((x) => x.title),
      )}
      {list(
        'Clases renombradas',
        lessons.renamed.map((x) => `«${x.before}» → «${x.after}»`),
      )}
      {lessons.moved.length > 0 ? (
        <p>
          <strong>Orden:</strong> {lessons.moved.length}{' '}
          {lessons.moved.length === 1 ? 'clase cambió' : 'clases cambiaron'} de lugar.
        </p>
      ) : null}
      {lessons.videoChanged.length > 0 ? (
        <div>
          <h4 className="font-semibold">Videos nuevos o quitados</h4>
          <ul className="space-y-1">
            {lessons.videoChanged.map((v) => (
              <li key={v.lessonId} className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  {v.title}:{' '}
                  {v.after ? (v.before ? 'video reemplazado' : 'video nuevo') : 'sin video'}
                </span>
                {v.after ? (
                  <button
                    type="button"
                    className={secondaryButtonClass}
                    aria-pressed={watching === v.lessonId}
                    onClick={() => setWatching(watching === v.lessonId ? null : v.lessonId)}
                  >
                    {watching === v.lessonId ? 'Cerrar video' : 'Ver video nuevo'}{' '}
                    <span className="sr-only">de «{v.title}»</span>
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
          {current ? (
            <LessonPlayer
              key={current.lessonId}
              courseId={courseId}
              lessonId={current.lessonId}
              lessonTitle={current.title}
            />
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
interface DirectorCourse {
  id: string;
  title: string;
  description: string;
  status: string;
  modality: string;
  priceCents: number | null;
  durationSeconds: number;
  category: Category;
  teacher: { name: string };
  sections: Array<{ id: string; title: string; lessons: Array<{ id: string; title: string }> }>;
  pendingChange: { proposed: { modality: string; priceCents: number | null } } | null;
  /** Spec 015 (FR-028) */
  lessonsWithoutVideo?: number;
}

/**
 * Spec 015 (FR-030): la Dirección ve los videos del curso antes de aprobarlo. La URL firmada y el control de acceso
 * son los mismos que para el alumno (progress decide: solo Dirección para cursos en revisión).
 */
function ReviewLessons({ course }: { course: DirectorCourse }) {
  const [watching, setWatching] = useState<string | null>(null);
  const lessons = course.sections.flatMap((x) => x.lessons);
  const current = lessons.find((l) => l.id === watching) ?? null;
  return (
    <section aria-label={`Clases de ${course.title}`} className="space-y-3">
      <ol className="space-y-1">
        {course.sections.map((sec) =>
          sec.lessons.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center justify-between gap-2">
              <span>
                {sec.title} · {l.title}
              </span>
              <button
                type="button"
                className={secondaryButtonClass}
                aria-pressed={watching === l.id}
                onClick={() => setWatching(watching === l.id ? null : l.id)}
              >
                {watching === l.id ? 'Cerrar video' : 'Ver video'}{' '}
                <span className="sr-only">de «{l.title}»</span>
              </button>
            </li>
          )),
        )}
      </ol>
      {current ? (
        <LessonPlayer
          key={current.id}
          courseId={course.id}
          lessonId={current.id}
          lessonTitle={current.title}
        />
      ) : null}
    </section>
  );
}

function SubmissionRow({ s, onDone }: { s: Submission; onDone: () => void }) {
  const { authedApi } = useAuth();
  const [course, setCourse] = useState<DirectorCourse | null>(null);
  const [diff, setDiff] = useState<CourseDiff | null>(null);
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'idle' | 'approve' | 'reject'>('idle');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const toggle = async () => {
    setOpen((o) => !o);
    if (!course) {
      try {
        setCourse(await authedApi<DirectorCourse>(`/api/catalog/director/courses/${s.courseId}`));
        if (s.hasDraftChanges) {
          setDiff(await authedApi<CourseDiff>(`/api/catalog/director/submissions/${s.id}/diff`));
        }
      } catch (e) {
        setError(message(e));
      }
    }
  };
  const decide = async (kind: 'approve' | 'reject', as?: 'coming_soon') => {
    setError('');
    if (kind === 'reject' && reason.trim().length < 5)
      return setError('Escribe el motivo del rechazo (al menos 5 caracteres): lo verá el docente.');
    setBusy(true);
    try {
      await authedApi(`/api/catalog/director/submissions/${s.id}/${kind}`, {
        method: 'POST',
        ...(kind === 'reject' ? { json: { reason: reason.trim() } } : as ? { json: { as } } : {}),
      });
      onDone();
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  };
  return (
    <li className="rounded-card border border-line bg-surface shadow-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-lg font-bold">{s.courseTitle}</h3>
          <p className="text-sm text-muted">
            {s.kind === 'initial'
              ? 'Publicación nueva'
              : s.hasDraftChanges
                ? 'Cambios a un curso publicado'
                : 'Cambio de precio, modalidad o ventana'}{' '}
            · Docente: {s.teacherName} · Enviado el {formatDateTime(s.submittedAt)}
          </p>
        </div>
        <button
          type="button"
          className={secondaryButtonClass}
          aria-expanded={open}
          onClick={toggle}
        >
          {open ? 'Ocultar' : 'Examinar'} <span className="sr-only">{s.courseTitle}</span>
        </button>
      </div>
      {open ? (
        <div className="mt-4 space-y-4">
          {course ? (
            <div className="space-y-2 rounded-btn bg-surface-2 p-3">
              <p>
                <strong>Categoría:</strong> {course.category.name} · <strong>Estado:</strong>{' '}
                {STATUS_LABEL[course.status] ?? course.status} · <strong>Modalidad:</strong>{' '}
                {course.modality === 'paid'
                  ? `De pago ${formatPrice(course.priceCents)}`
                  : 'Gratuito por tiempo limitado'}
              </p>
              <p className="whitespace-pre-line">{course.description}</p>
              <p>
                <strong>Temario:</strong> {course.sections.length} secciones,{' '}
                {course.sections.reduce((n, x) => n + x.lessons.length, 0)} clases
                {course.lessonsWithoutVideo ? (
                  <>
                    {' '}
                    · <strong>Sin video:</strong> {course.lessonsWithoutVideo}
                  </>
                ) : null}
              </p>
              {(course.status === 'in_review' || course.status === 'published') && !diff ? (
                <ReviewLessons course={course} />
              ) : null}
              {diff ? <SubmissionDiff diff={diff} courseId={course.id} /> : null}
              {course.pendingChange ? (
                <p>
                  <strong>Cambio propuesto:</strong>{' '}
                  {course.pendingChange.proposed.modality === 'paid'
                    ? `De pago ${formatPrice(course.pendingChange.proposed.priceCents)}`
                    : 'Gratuito por tiempo limitado'}
                </p>
              ) : null}
            </div>
          ) : (
            <p role="status">Cargando el curso…</p>
          )}
          {error ? <Alert kind="error">{error}</Alert> : null}
          {mode === 'idle' ? (
            <div className="flex flex-wrap gap-3">
              <Button type="button" onClick={() => setMode('approve')}>
                Autorizar
              </Button>
              <button
                type="button"
                className={secondaryButtonClass}
                onClick={() => setMode('reject')}
              >
                Rechazar
              </button>
            </div>
          ) : mode === 'approve' ? (
            <Alert kind="info">
              <p>
                <strong>¿Autorizas «{s.courseTitle}»?</strong>{' '}
                {s.kind === 'initial'
                  ? 'El curso se publicará en el catálogo.'
                  : s.hasDraftChanges
                    ? 'Los cambios se publicarán de inmediato para los alumnos.'
                    : 'El cambio regirá de inmediato.'}
              </p>
              <div className="mt-2 flex flex-wrap gap-3">
                <Button type="button" disabled={busy} onClick={() => decide('approve')}>
                  Sí, autorizar
                </Button>
                {s.kind === 'initial' ? (
                  // Spec 017 (FR-026): se ve en el catálogo como «Próximamente», sin venderse aún.
                  <button
                    type="button"
                    className={secondaryButtonClass}
                    disabled={busy}
                    onClick={() => decide('approve', 'coming_soon')}
                  >
                    Autorizar como «Próximamente»
                  </button>
                ) : null}
                <button
                  type="button"
                  className={secondaryButtonClass}
                  onClick={() => setMode('idle')}
                >
                  Cancelar
                </button>
              </div>
            </Alert>
          ) : (
            <div className="space-y-2">
              <label htmlFor={`reason-${s.id}`} className="block font-semibold">
                Motivo del rechazo (lo verá el docente)
              </label>
              <textarea
                id={`reason-${s.id}`}
                rows={3}
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="block w-full rounded-btn border border-field p-2 text-base"
              />
              <div className="flex gap-3">
                <Button type="button" disabled={busy} onClick={() => decide('reject')}>
                  Confirmar el rechazo
                </Button>
                <button
                  type="button"
                  className={secondaryButtonClass}
                  onClick={() => setMode('idle')}
                >
                  Cancelar
                </button>
              </div>
            </div>
          )}
        </div>
      ) : null}
    </li>
  );
}

export function ReviewInbox() {
  const { authedApi } = useAuth();
  const { state, reload } = useLoad(
    () => authedApi<{ items: Submission[] }>('/api/catalog/director/submissions'),
    [],
  );
  return (
    <div className="space-y-6">
      <PageTitle>Revisión de cursos</PageTitle>
      <DirectorNav current="/direccion/revision" />
      {state.s === 'loading' ? (
        <Loading label="Cargando la bandeja" />
      ) : state.s === 'error' ? (
        <Failure m={state.m} retry={reload} />
      ) : state.data.items.length === 0 ? (
        <p className="rounded-card border border-line bg-surface shadow-card p-6">
          No hay cursos pendientes de revisión.
        </p>
      ) : (
        <>
          <p className="text-sm text-muted">Del más antiguo al más reciente.</p>
          <ul className="space-y-3">
            {state.data.items.map((s) => (
              <SubmissionRow key={s.id} s={s} onDone={reload} />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

export function CategoriesAdmin() {
  const { authedApi } = useAuth();
  const { state, reload } = useLoad(
    () => authedApi<{ items: Category[] }>('/api/catalog/categories'),
    [],
  );
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [editing, setEditing] = useState<{ id: string; name: string; description: string } | null>(
    null,
  );

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setNotice(null);
    try {
      await fn();
      setNotice({ kind: 'ok', text: ok });
      reload();
    } catch (e) {
      setNotice({ kind: 'error', text: message(e) });
    }
  };
  return (
    <div className="space-y-6">
      <PageTitle>Categorías</PageTitle>
      <DirectorNav current="/direccion/categorias" />
      {notice ? <Alert kind={notice.kind}>{notice.text}</Alert> : null}
      <form
        aria-label="Crear una categoría"
        className="max-w-xl space-y-3 rounded-card border border-line bg-surface shadow-card p-4"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (!name.trim())
            return setNotice({ kind: 'error', text: 'Escribe el nombre de la categoría.' });
          void run(async () => {
            await authedApi('/api/catalog/categories', {
              method: 'POST',
              json: { name: name.trim(), description: description.trim() },
            });
            setName('');
            setDescription('');
          }, 'Categoría creada.');
        }}
      >
        <Field
          id="cat-name"
          name="name"
          label="Nombre"
          maxLength={80}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Field
          id="cat-desc"
          name="description"
          label="Descripción (opcional)"
          maxLength={300}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
        <Button type="submit">Crear la categoría</Button>
      </form>
      {state.s === 'loading' ? (
        <Loading label="Cargando categorías" />
      ) : state.s === 'error' ? (
        <Failure m={state.m} retry={reload} />
      ) : (
        <ul className="space-y-2">
          {state.data.items.map((c) => (
            <li key={c.id} className="rounded-card border border-line bg-surface shadow-card p-3">
              {editing?.id === c.id ? (
                <form
                  aria-label={`Renombrar ${c.name}`}
                  className="space-y-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void run(async () => {
                      await authedApi(`/api/catalog/categories/${c.id}`, {
                        method: 'PUT',
                        json: {
                          name: editing.name.trim(),
                          description: editing.description.trim(),
                        },
                      });
                      setEditing(null);
                    }, 'Categoría actualizada.');
                  }}
                >
                  <Field
                    id={`en-${c.id}`}
                    name="name"
                    label="Nombre"
                    value={editing.name}
                    onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                  />
                  <Field
                    id={`ed-${c.id}`}
                    name="description"
                    label="Descripción"
                    value={editing.description}
                    onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                  />
                  <div className="flex gap-2">
                    <Button type="submit">Guardar</Button>
                    <button
                      type="button"
                      className={secondaryButtonClass}
                      onClick={() => setEditing(null)}
                    >
                      Cancelar
                    </button>
                  </div>
                </form>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold">{c.name}</p>
                    <p className="text-sm text-muted">
                      {c.description || 'Sin descripción'} ·{' '}
                      <span className="font-mono">{c.slug}</span>
                    </p>
                  </div>
                  <button
                    type="button"
                    className={secondaryButtonClass}
                    onClick={() =>
                      setEditing({ id: c.id, name: c.name, description: c.description })
                    }
                    aria-label={`Editar la categoría ${c.name}`}
                  >
                    Editar
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface Coupon {
  id: string;
  code: string;
  discountPct: number;
  validFrom: string;
  validUntil: string;
  maxUses: number;
  usedCount: number;
  active: boolean;
}

export function CouponsAdmin() {
  const { authedApi } = useAuth();
  const { state, reload } = useLoad(
    () => authedApi<{ items: Coupon[] }>('/api/purchase/coupons'),
    [],
  );
  const [v, setV] = useState({ code: '', pct: '10', until: '', max: '100' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  async function create(e: FormEvent) {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (!/^[A-Za-z0-9_-]{3,40}$/.test(v.code))
      next['code'] = 'El código lleva de 3 a 40 letras, números, guion o guion bajo';
    const pct = Number(v.pct);
    if (!Number.isInteger(pct) || pct < 1 || pct > 100)
      next['pct'] = 'El descuento es un entero entre 1 y 100';
    const until = localInputToIso(v.until);
    if (!until) next['until'] = 'Indica hasta cuándo es válido (hora de Lima)';
    const max = Number(v.max);
    if (!Number.isInteger(max) || max < 1)
      next['max'] = 'Los usos máximos son un entero de 1 o más';
    setErrors(next);
    setNotice(null);
    if (Object.keys(next).length > 0) return;
    try {
      await authedApi('/api/purchase/coupons', {
        method: 'POST',
        json: { code: v.code, discountPct: pct, validUntil: until, maxUses: max },
      });
      setV({ code: '', pct: '10', until: '', max: '100' });
      setNotice({ kind: 'ok', text: 'Cupón creado.' });
      reload();
    } catch (err) {
      setNotice({ kind: 'error', text: message(err) });
    }
  }
  return (
    <div className="space-y-6">
      <PageTitle>Cupones de descuento</PageTitle>
      <DirectorNav current="/direccion/cupones" />
      {notice ? <Alert kind={notice.kind}>{notice.text}</Alert> : null}
      <form
        onSubmit={create}
        noValidate
        aria-label="Crear un cupón"
        className="grid max-w-3xl gap-3 rounded-card border border-line bg-surface shadow-card p-4 sm:grid-cols-2"
      >
        <Field
          id="cp-code"
          name="code"
          label="Código"
          autoComplete="off"
          value={v.code}
          onChange={(e) => setV({ ...v, code: e.target.value })}
          error={errors['code']}
        />
        <Field
          id="cp-pct"
          name="pct"
          type="number"
          min={1}
          max={100}
          label="Descuento (%)"
          value={v.pct}
          onChange={(e) => setV({ ...v, pct: e.target.value })}
          error={errors['pct']}
        />
        <Field
          id="cp-until"
          name="until"
          type="datetime-local"
          label="Válido hasta (hora de Lima)"
          value={v.until}
          onChange={(e) => setV({ ...v, until: e.target.value })}
          error={errors['until']}
        />
        <Field
          id="cp-max"
          name="max"
          type="number"
          min={1}
          label="Usos máximos"
          value={v.max}
          onChange={(e) => setV({ ...v, max: e.target.value })}
          error={errors['max']}
        />
        <div className="sm:col-span-2">
          <Button type="submit">Crear el cupón</Button>
        </div>
      </form>
      {state.s === 'loading' ? (
        <Loading label="Cargando cupones" />
      ) : state.s === 'error' ? (
        <Failure m={state.m} retry={reload} />
      ) : state.data.items.length === 0 ? (
        <p>Aún no hay cupones.</p>
      ) : (
        <ul className="space-y-2">
          {state.data.items.map((c) => (
            <li
              key={c.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-surface shadow-card p-3"
            >
              <div>
                <p className="font-mono text-lg font-bold">{c.code}</p>
                <p className="text-sm text-muted">
                  {c.discountPct} % · válido hasta {formatDateTime(c.validUntil)} · usos{' '}
                  {c.usedCount} de {c.maxUses} ·{' '}
                  <strong>{c.active ? 'Activo' : 'Desactivado'}</strong>
                </p>
              </div>
              {c.active ? (
                <button
                  type="button"
                  className={secondaryButtonClass}
                  aria-label={`Desactivar el cupón ${c.code}`}
                  onClick={async () => {
                    try {
                      await authedApi(`/api/purchase/coupons/${c.id}/deactivate`, {
                        method: 'POST',
                      });
                      setNotice({ kind: 'ok', text: `Cupón ${c.code} desactivado.` });
                      reload();
                    } catch (err) {
                      setNotice({ kind: 'error', text: message(err) });
                    }
                  }}
                >
                  Desactivar
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ReviewsAdmin() {
  const { authedApi } = useAuth();
  const [slug, setSlug] = useState('');
  const [loaded, setLoaded] = useState<{ slug: string; items: Review[] } | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [hiding, setHiding] = useState<{ id: string; reason: string } | null>(null);

  const search = useCallback(
    async (s: string) => {
      setNotice(null);
      try {
        const r = await authedApi<{ items: Review[] }>(
          `/api/catalog/courses/${encodeURIComponent(s)}/reviews?pageSize=50`,
        );
        setLoaded({ slug: s, items: r.items });
      } catch (e) {
        setLoaded(null);
        setNotice({ kind: 'error', text: message(e) });
      }
    },
    [authedApi],
  );
  const toggle = async (r: Review, hidden: boolean, reason?: string) => {
    try {
      await authedApi(`/api/catalog/reviews/${r.id}/visibility`, {
        method: 'PUT',
        json: { hidden, ...(reason ? { reason } : {}) },
      });
      setHiding(null);
      if (loaded) await search(loaded.slug);
      setNotice({ kind: 'ok', text: hidden ? 'Reseña oculta.' : 'Reseña visible de nuevo.' });
    } catch (e) {
      setNotice({ kind: 'error', text: message(e) });
    }
  };
  return (
    <div className="space-y-6">
      <PageTitle>Moderación de reseñas</PageTitle>
      <DirectorNav current="/direccion/resenas" />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (slug.trim()) void search(slug.trim());
        }}
        aria-label="Buscar las reseñas de un curso"
        className="max-w-xl space-y-3"
      >
        <Field
          id="rv-slug"
          name="slug"
          label="Identificador del curso (slug)"
          hint="Es la parte final de la dirección del curso, por ejemplo introduccion-a-sql-ab12cd."
          value={slug}
          onChange={(e) => setSlug(e.target.value)}
        />
        <Button type="submit">Ver las reseñas</Button>
      </form>
      {notice ? <Alert kind={notice.kind}>{notice.text}</Alert> : null}
      {loaded ? (
        loaded.items.length === 0 ? (
          <p>Este curso no tiene reseñas.</p>
        ) : (
          <ul className="space-y-3">
            {loaded.items.map((r) => (
              <li key={r.id} className="rounded-card border border-line bg-surface shadow-card p-4">
                <p className="font-semibold">
                  {r.authorName} · {r.rating} de 5{' '}
                  {(r as Review & { hidden?: boolean }).hidden ? (
                    <span className="ml-2 rounded-full bg-surface-2 px-2 text-sm font-semibold">
                      Oculta
                    </span>
                  ) : null}
                </p>
                <p className="mt-1 whitespace-pre-line">{r.comment}</p>
                {(r as Review & { hidden?: boolean }).hidden ? (
                  <button
                    type="button"
                    className={`${secondaryButtonClass} mt-2`}
                    onClick={() => toggle(r, false)}
                  >
                    Mostrar de nuevo <span className="sr-only">la reseña de {r.authorName}</span>
                  </button>
                ) : hiding?.id === r.id ? (
                  <div className="mt-2 space-y-2">
                    <label htmlFor={`hr-${r.id}`} className="block font-semibold">
                      Motivo (obligatorio)
                    </label>
                    <textarea
                      id={`hr-${r.id}`}
                      rows={2}
                      maxLength={500}
                      value={hiding.reason}
                      onChange={(e) => setHiding({ id: r.id, reason: e.target.value })}
                      className="block w-full rounded-btn border border-field p-2 text-base"
                    />
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        disabled={!hiding.reason.trim()}
                        onClick={() => toggle(r, true, hiding.reason.trim())}
                      >
                        Ocultar la reseña
                      </Button>
                      <button
                        type="button"
                        className={secondaryButtonClass}
                        onClick={() => setHiding(null)}
                      >
                        Cancelar
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    className={`${secondaryButtonClass} mt-2`}
                    onClick={() => setHiding({ id: r.id, reason: '' })}
                  >
                    Ocultar <span className="sr-only">la reseña de {r.authorName}</span>
                  </button>
                )}
              </li>
            ))}
          </ul>
        )
      ) : null}
    </div>
  );
}

interface SecurityEvent {
  id: string;
  type: string;
  userId: string | null;
  ip: string;
  createdAt: string;
  metadata: Record<string, unknown>;
}
interface SessionItem {
  id: string;
  device: string;
  ip: string;
  country: string | null;
  createdAt: string;
  endedAt: string | null;
  endReason: string | null;
  suspicious: boolean;
}
const EVENT_TYPES: Record<string, string> = {
  register: 'Registro',
  login_ok: 'Inicio de sesión',
  login_failed: 'Inicio fallido',
  login_blocked: 'Cuenta bloqueada',
  logout: 'Cierre de sesión',
  session_evicted: 'Sesión cerrada por el límite',
  session_suspicious: 'Sesión sospechosa',
  password_reset_requested: 'Recuperación solicitada',
  password_reset_done: 'Contraseña restablecida',
  email_verified: 'Correo verificado',
  role_changed: 'Cambio de rol',
  'teacher_application.submitted': 'Postulación enviada',
  'teacher_application.approved': 'Postulación aprobada',
  'teacher_application.rejected': 'Postulación rechazada',
  'teacher_invitation.created': 'Invitación a docente',
  'teacher_invitation.resent': 'Invitación reenviada',
  'teacher_invitation.revoked': 'Invitación revocada',
  'teacher_invitation.accepted': 'Invitación aceptada',
  'teacher_invitation.expired': 'Invitación vencida',
  'teacher_role.removed': 'Rol Docente quitado',
  token_reuse: 'Reutilización de token',
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function SecurityAdmin() {
  const { authedApi } = useAuth();
  const [type, setType] = useState('');
  const [userFilter, setUserFilter] = useState('');
  const [applied, setApplied] = useState({ type: '', userId: '' });
  const [cursor, setCursor] = useState<string | null>(null);
  const [stack, setStack] = useState<Array<string | null>>([]);
  const [filterError, setFilterError] = useState<string | undefined>();
  const q = new URLSearchParams({
    limit: '10',
    ...(applied.type ? { type: applied.type } : {}),
    ...(applied.userId ? { userId: applied.userId } : {}),
    ...(cursor ? { cursor } : {}),
  });
  const events = useLoad(
    () =>
      authedApi<{ items: SecurityEvent[]; nextCursor: string | null }>(
        `/api/auth/security-events?${q.toString()}`,
      ),
    [applied, cursor],
  );

  const [lookup, setLookup] = useState('');
  const [lookupError, setLookupError] = useState<string | undefined>();
  const [sessions, setSessions] = useState<SessionItem[] | null>(null);
  const [role, setRole] = useState({ userId: '', role: 'teacher' });
  const [roleError, setRoleError] = useState<string | undefined>();
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  return (
    <div className="space-y-10">
      <PageTitle>Seguridad</PageTitle>
      <DirectorNav current="/direccion/seguridad" />
      {notice ? <Alert kind={notice.kind}>{notice.text}</Alert> : null}

      <Section title="Eventos de seguridad" id="eventos">
        <form
          aria-label="Filtrar los eventos de seguridad"
          className="grid max-w-3xl gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (userFilter && !UUID.test(userFilter.trim()))
              return setFilterError('El identificador de la cuenta debe ser un UUID');
            setFilterError(undefined);
            setStack([]);
            setCursor(null);
            setApplied({ type, userId: userFilter.trim() });
          }}
        >
          <div>
            <label htmlFor="ev-type" className="block text-base font-semibold">
              Tipo de evento
            </label>
            <select
              id="ev-type"
              value={type}
              onChange={(e) => setType(e.target.value)}
              className={select}
            >
              <option value="">Todos</option>
              {Object.entries(EVENT_TYPES).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <Field
            id="ev-user"
            name="userId"
            label="Cuenta (identificador)"
            autoComplete="off"
            value={userFilter}
            onChange={(e) => setUserFilter(e.target.value)}
            error={filterError}
          />
          <div className="sm:col-span-2">
            <Button type="submit">Aplicar los filtros</Button>
          </div>
        </form>
        {events.state.s === 'loading' ? (
          <Loading label="Cargando eventos" />
        ) : events.state.s === 'error' ? (
          <Failure m={events.state.m} retry={events.reload} />
        ) : events.state.data.items.length === 0 ? (
          <p>No hay eventos con esos filtros.</p>
        ) : (
          <>
            <div
              tabIndex={0}
              role="region"
              aria-label="Tabla desplazable"
              className="overflow-x-auto rounded-card border border-line bg-surface shadow-card"
            >
              <table className="w-full text-left">
                <caption className="sr-only">
                  Eventos de seguridad, del más reciente al más antiguo
                </caption>
                <thead className="bg-surface-2">
                  <tr>
                    <th scope="col" className="p-3">
                      Fecha
                    </th>
                    <th scope="col" className="p-3">
                      Evento
                    </th>
                    <th scope="col" className="p-3">
                      Cuenta
                    </th>
                    <th scope="col" className="p-3">
                      IP
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {events.state.data.items.map((e) => (
                    <tr key={e.id} className="border-t border-line">
                      <td className="p-3">{formatDateTime(e.createdAt)}</td>
                      <td className="p-3">{EVENT_TYPES[e.type] ?? e.type}</td>
                      <td className="p-3 font-mono text-sm">{e.userId ?? '—'}</td>
                      <td className="p-3 font-mono text-sm">{e.ip}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <nav aria-label="Paginación de eventos" className="flex items-center justify-between">
              <button
                type="button"
                className={secondaryButtonClass}
                disabled={stack.length === 0}
                onClick={() => {
                  const prev = [...stack];
                  setCursor(prev.pop() ?? null);
                  setStack(prev);
                }}
              >
                ← Más recientes
              </button>
              <button
                type="button"
                className={secondaryButtonClass}
                disabled={!events.state.data.nextCursor}
                onClick={() => {
                  setStack((s) => [...s, cursor]);
                  setCursor(events.state.s === 'ok' ? events.state.data.nextCursor : null);
                }}
              >
                Más antiguos →
              </button>
            </nav>
          </>
        )}
      </Section>

      <Section title="Sesiones de una cuenta" id="sesiones">
        <form
          aria-label="Consultar las sesiones de una cuenta"
          className="max-w-xl space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!UUID.test(lookup.trim()))
              return setLookupError('El identificador de la cuenta debe ser un UUID');
            setLookupError(undefined);
            try {
              setSessions(
                (
                  await authedApi<{ items: SessionItem[] }>(
                    `/api/auth/users/${lookup.trim()}/sessions?limit=20`,
                  )
                ).items,
              );
            } catch (err) {
              setSessions(null);
              setNotice({ kind: 'error', text: message(err) });
            }
          }}
        >
          <Field
            id="se-user"
            name="userId"
            label="Identificador de la cuenta"
            autoComplete="off"
            value={lookup}
            onChange={(e) => setLookup(e.target.value)}
            error={lookupError}
          />
          <Button type="submit">Ver las sesiones</Button>
        </form>
        {sessions ? (
          sessions.length === 0 ? (
            <p>La cuenta no tiene sesiones.</p>
          ) : (
            <div
              tabIndex={0}
              role="region"
              aria-label="Tabla desplazable"
              className="overflow-x-auto rounded-card border border-line bg-surface shadow-card"
            >
              <table className="w-full text-left">
                <caption className="sr-only">Sesiones de la cuenta</caption>
                <thead className="bg-surface-2">
                  <tr>
                    <th scope="col" className="p-3">
                      Dispositivo
                    </th>
                    <th scope="col" className="p-3">
                      País
                    </th>
                    <th scope="col" className="p-3">
                      Inicio
                    </th>
                    <th scope="col" className="p-3">
                      Fin
                    </th>
                    <th scope="col" className="p-3">
                      Sospechosa
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {sessions.map((s) => (
                    <tr key={s.id} className="border-t border-line">
                      <td className="p-3">{s.device}</td>
                      <td className="p-3">{s.country ?? '—'}</td>
                      <td className="p-3">{formatDateTime(s.createdAt)}</td>
                      <td className="p-3">
                        {s.endedAt
                          ? `${formatDateTime(s.endedAt)} (${s.endReason ?? '—'})`
                          : 'Abierta'}
                      </td>
                      <td className="p-3">{s.suspicious ? 'Sí' : 'No'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : null}
      </Section>

      <Section title="Cambiar el rol de una cuenta" id="roles">
        <form
          aria-label="Cambiar el rol de una cuenta"
          className="max-w-xl space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!UUID.test(role.userId.trim()))
              return setRoleError('El identificador de la cuenta debe ser un UUID');
            setRoleError(undefined);
            try {
              await authedApi(`/api/auth/users/${role.userId.trim()}/role`, {
                method: 'PUT',
                json: { role: role.role },
              });
              setNotice({
                kind: 'ok',
                text: 'Rol actualizado. La persona verá el cambio al renovar su sesión.',
              });
            } catch (err) {
              setNotice({ kind: 'error', text: message(err) });
            }
          }}
        >
          <Field
            id="ro-user"
            name="userId"
            label="Identificador de la cuenta"
            autoComplete="off"
            value={role.userId}
            onChange={(e) => setRole({ ...role, userId: e.target.value })}
            error={roleError}
          />
          <div>
            <label htmlFor="ro-role" className="block text-base font-semibold">
              Nuevo rol
            </label>
            <select
              id="ro-role"
              value={role.role}
              onChange={(e) => setRole({ ...role, role: e.target.value })}
              className={select}
            >
              <option value="student">Estudiante</option>
              <option value="teacher">Docente</option>
              <option value="director">Dirección</option>
            </select>
          </div>
          <Button type="submit">Cambiar el rol</Button>
        </form>
      </Section>
    </div>
  );
}
