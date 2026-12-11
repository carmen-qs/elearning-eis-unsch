'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiError, api, fieldErrors } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatDateTime, formatDuration } from '@/lib/format';
import {
  isoToLocalInput,
  localInputToIso,
  moveItem,
  STATUS_LABEL,
  toDraft,
  toSyllabusInput,
  type SectionDraft,
} from '@/lib/teacher';
import type { Category, DraftSummary, Section } from '@/lib/types';
import { Alert, Button, Field, PageTitle, buttonClass, secondaryButtonClass } from './ui';
import { LessonCaptions, useCourseCaptions } from './LessonCaptions';
import { LessonVideos } from './LessonVideos';

interface ManagedSummary {
  id: string;
  slug: string;
  title: string;
  status: 'draft' | 'in_review' | 'published' | 'rejected' | 'coming_soon';
  version: number;
  rejectionReason: string | null;
  hasPendingChange: boolean;
  updatedAt: string;
}
interface Managed extends ManagedSummary {
  description: string;
  category: Category;
  modality: 'paid' | 'free_limited';
  priceCents: number | null;
  accessWindow: { start: string; end: string; minProgressPct: number } | null;
  durationSeconds: number;
  sections: Section[];
  pendingChange: { submissionId: string; submittedAt: string } | null;
  /** Spec 015 (FR-028) */
  lessonsWithoutVideo?: number;
  lastChangeDecision: { status: string; reason: string | null } | null;
  /** Spec 017: versión en borrador de un curso vivo (lo que se edita aquí). */
  draft: DraftSummary | null;
}

const isLive = (status: string) => status === 'published' || status === 'coming_soon';

/**
 * Spec 017 (US7, FR-034): en un curso vivo todo cambio queda en una versión en borrador que revisa la Dirección.
 */
function DraftBanner({
  course,
  onSubmit,
  onWithdraw,
  onDiscard,
}: {
  course: Managed;
  onSubmit: () => void;
  onWithdraw: () => void;
  onDiscard: () => void;
}) {
  if (!isLive(course.status)) return null;
  const d = course.draft;
  if (!d) {
    return (
      <Alert kind="info">
        Los cambios que hagas a este curso quedan en una versión en borrador: los alumnos siguen
        viendo la publicada hasta que la Dirección apruebe tus cambios.
      </Alert>
    );
  }
  if (d.status === 'in_review') {
    return (
      <Alert kind="info">
        <p>
          <strong>Tus cambios están en revisión.</strong> Los alumnos ven la versión publicada hasta
          que la Dirección los apruebe. Para seguir editando, retíralos de la revisión.
        </p>
        <div className="mt-2">
          <button type="button" className={secondaryButtonClass} onClick={onWithdraw}>
            Retirar de la revisión
          </button>
        </div>
      </Alert>
    );
  }
  return (
    <div className="space-y-3">
      {d.lastRejectionReason ? (
        <Alert kind="error">
          <strong>La Dirección rechazó tus cambios.</strong> Motivo: {d.lastRejectionReason}
        </Alert>
      ) : null}
      <Alert kind="info">
        <p>
          <strong>Estás editando una versión en borrador: los alumnos ven la publicada.</strong>{' '}
          Último cambio: {formatDateTime(d.updatedAt)}.
        </p>
        <div className="mt-2 flex flex-wrap gap-3">
          <Button type="button" onClick={onSubmit}>
            Enviar cambios a revisión
          </Button>
          <button type="button" className={secondaryButtonClass} onClick={onDiscard}>
            Descartar el borrador
          </button>
        </div>
      </Alert>
    </div>
  );
}

const message = (err: unknown) =>
  err instanceof ApiError ? err.message : 'Ocurrió un error inesperado. Inténtalo de nuevo.';
const select =
  'block min-h-11 w-full rounded-btn border border-field bg-surface px-3 py-2 text-base';

function StatusBadge({ status }: { status: string }) {
  const color =
    status === 'published'
      ? 'bg-ok text-ok-ink'
      : status === 'rejected'
        ? 'bg-danger text-danger-ink'
        : status === 'in_review'
          ? 'bg-warn text-warn-ink'
          : 'bg-surface-2 text-ink';
  return (
    <span className={`rounded-full px-3 py-1 text-sm font-semibold ${color}`}>
      {STATUS_LABEL[status] ?? status}
    </span>
  );
}

export function TeacherHome() {
  const { authedApi } = useAuth();
  const [state, setState] = useState<
    { s: 'loading' } | { s: 'ok'; items: ManagedSummary[] } | { s: 'error'; m: string }
  >({ s: 'loading' });
  const load = useCallback(() => {
    setState({ s: 'loading' });
    authedApi<{ items: ManagedSummary[] }>('/api/catalog/teacher/courses').then(
      (r) => setState({ s: 'ok', items: r.items }),
      (e: unknown) => setState({ s: 'error', m: message(e) }),
    );
  }, [authedApi]);
  useEffect(load, [load]);
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageTitle>Mis cursos como docente</PageTitle>
        <Link href="/docente/nuevo" className={`${buttonClass} no-underline !text-on-primary`}>
          Crear un curso
        </Link>
      </div>
      <div className="mt-6">
        {state.s === 'loading' ? (
          <div role="status" aria-label="Cargando tus cursos">
            <div className="skeleton h-24 w-full" aria-hidden="true" />
            <span className="sr-only">Cargando tus cursos…</span>
          </div>
        ) : state.s === 'error' ? (
          <Alert kind="error">
            <p>{state.m}</p>
            <button type="button" className="mt-2 font-semibold underline" onClick={load}>
              Reintentar
            </button>
          </Alert>
        ) : state.items.length === 0 ? (
          <p className="rounded-card border border-line bg-surface shadow-card p-6">
            Todavía no creaste cursos. Empieza con «Crear un curso».
          </p>
        ) : (
          <ul className="space-y-3">
            {state.items.map((c) => (
              <li
                key={c.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-surface shadow-card p-4"
              >
                <div>
                  <h2 className="text-lg font-bold">
                    <Link href={`/docente/${c.id}`}>{c.title}</Link>
                  </h2>
                  <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
                    <StatusBadge status={c.status} />
                    {c.hasPendingChange ? (
                      <span className="font-semibold text-warn-ink">
                        Cambio pendiente de autorización
                      </span>
                    ) : null}
                    <span>Actualizado el {formatDateTime(c.updatedAt)}</span>
                  </p>
                  {c.status === 'rejected' && c.rejectionReason ? (
                    <p className="mt-1 text-sm text-danger-ink">
                      Motivo del rechazo: {c.rejectionReason}
                    </p>
                  ) : null}
                </div>
                <Link href={`/docente/${c.id}`} className={`${secondaryButtonClass} no-underline`}>
                  Abrir <span className="sr-only">el curso {c.title}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function useCategories() {
  const [cats, setCats] = useState<Category[]>([]);
  useEffect(() => {
    api<{ items: Category[] }>('/api/catalog/categories').then(
      (r) => setCats(r.items),
      () => undefined,
    );
  }, []);
  return cats;
}

interface CourseFormValues {
  title: string;
  description: string;
  categoryId: string;
  modality: 'paid' | 'free_limited';
  price: string;
  start: string;
  end: string;
  minPct: string;
}
const emptyForm: CourseFormValues = {
  title: '',
  description: '',
  categoryId: '',
  modality: 'paid',
  price: '',
  start: '',
  end: '',
  minPct: '80',
};

/** Campos del curso: los precios se escriben en soles y viajan en céntimos (DA-004). */
function CourseFields({
  v,
  set,
  errors,
  cats,
}: {
  v: CourseFormValues;
  set: (p: Partial<CourseFormValues>) => void;
  errors: Record<string, string>;
  cats: Category[];
}) {
  return (
    <div className="space-y-4">
      <Field
        id="c-title"
        name="title"
        label="Título"
        required
        maxLength={160}
        hint="Entre 5 y 160 caracteres."
        value={v.title}
        onChange={(e) => set({ title: e.target.value })}
        error={errors['title']}
      />
      <div>
        <label htmlFor="c-description" className="block text-base font-semibold">
          Descripción
        </label>
        <textarea
          id="c-description"
          name="description"
          rows={5}
          maxLength={5000}
          value={v.description}
          onChange={(e) => set({ description: e.target.value })}
          className="block w-full rounded-btn border border-field bg-surface p-2 text-base"
        />
      </div>
      <div>
        <label htmlFor="c-category" className="block text-base font-semibold">
          Categoría
        </label>
        <select
          id="c-category"
          name="categoryId"
          required
          value={v.categoryId}
          onChange={(e) => set({ categoryId: e.target.value })}
          aria-invalid={errors['categoryId'] ? true : undefined}
          aria-describedby={errors['categoryId'] ? 'c-category-error' : undefined}
          className={select}
        >
          <option value="">Elige una categoría</option>
          {cats.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        {errors['categoryId'] ? (
          <p id="c-category-error" className="text-sm font-medium text-danger-ink">
            {errors['categoryId']}
          </p>
        ) : null}
      </div>
      <div>
        <label htmlFor="c-modality" className="block text-base font-semibold">
          Modalidad
        </label>
        <select
          id="c-modality"
          name="modality"
          value={v.modality}
          onChange={(e) => set({ modality: e.target.value as CourseFormValues['modality'] })}
          className={select}
        >
          <option value="paid">De pago</option>
          <option value="free_limited">Gratuito por tiempo limitado</option>
        </select>
      </div>
      {v.modality === 'paid' ? (
        <Field
          id="c-price"
          name="price"
          type="number"
          min={1}
          step="0.01"
          inputMode="decimal"
          label="Precio (S/)"
          value={v.price}
          onChange={(e) => set({ price: e.target.value })}
          error={errors['priceCents'] ?? errors['price']}
        />
      ) : (
        <fieldset className="space-y-3 rounded-btn border border-line p-3">
          <legend className="px-1 font-semibold">Ventana de acceso gratuito (hora de Lima)</legend>
          <Field
            id="c-start"
            name="start"
            type="datetime-local"
            label="Inicio"
            value={v.start}
            onChange={(e) => set({ start: e.target.value })}
            error={errors['accessStart']}
          />
          <Field
            id="c-end"
            name="end"
            type="datetime-local"
            label="Fin"
            value={v.end}
            onChange={(e) => set({ end: e.target.value })}
            error={errors['accessEnd']}
          />
          <Field
            id="c-pct"
            name="minPct"
            type="number"
            min={1}
            max={100}
            label="Avance mínimo para certificar (%)"
            value={v.minPct}
            onChange={(e) => set({ minPct: e.target.value })}
            error={errors['minProgressPct']}
          />
        </fieldset>
      )}
    </div>
  );
}

function toApiBody(v: CourseFormValues) {
  const body: Record<string, unknown> = {
    title: v.title.trim(),
    description: v.description,
    categoryId: v.categoryId,
    modality: v.modality,
  };
  if (v.modality === 'paid') {
    const cents = Math.round(Number(v.price) * 100);
    if (v.price && Number.isFinite(cents) && cents > 0) body['priceCents'] = cents;
  } else {
    const start = localInputToIso(v.start);
    const end = localInputToIso(v.end);
    if (start) body['accessStart'] = start;
    if (end) body['accessEnd'] = end;
    if (v.minPct) body['minProgressPct'] = Number(v.minPct);
  }
  return body;
}

export function NewCourse() {
  const { authedApi } = useAuth();
  const router = useRouter();
  const cats = useCategories();
  const [v, setV] = useState<CourseFormValues>(emptyForm);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [sending, setSending] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (v.title.trim().length < 5) next['title'] = 'El título debe tener al menos 5 caracteres';
    if (!v.categoryId) next['categoryId'] = 'Elige una categoría';
    setErrors(next);
    setFormError('');
    if (Object.keys(next).length > 0) return;
    setSending(true);
    try {
      const c = await authedApi<{ id: string }>('/api/catalog/teacher/courses', {
        method: 'POST',
        json: toApiBody(v),
      });
      router.push(`/docente/${c.id}`);
    } catch (err) {
      setErrors(fieldErrors(err));
      setFormError(message(err));
    } finally {
      setSending(false);
    }
  }
  return (
    <div className="mx-auto max-w-2xl">
      <PageTitle>Crear un curso</PageTitle>
      <p className="mb-6 mt-2">
        Se crea como borrador: después armas el temario y lo envías a revisión de la Dirección.
      </p>
      <form onSubmit={submit} noValidate className="space-y-4" aria-label="Crear un curso">
        {formError ? <Alert kind="error">{formError}</Alert> : null}
        <CourseFields
          v={v}
          set={(p) => setV((x) => ({ ...x, ...p }))}
          errors={errors}
          cats={cats}
        />
        <Button type="submit" disabled={sending}>
          {sending ? 'Creando…' : 'Crear el borrador'}
        </Button>
      </form>
    </div>
  );
}

interface Stats {
  title: string;
  totalLessons: number;
  enrolled: number;
  learners: number;
  completedCourse: number;
  averageProgressPct: number;
  lessons: Array<{ lessonId: string; position: number; completed: number; started: number }>;
}
interface Faq {
  windowDays: number;
  items: Array<{ lessonId: string; question: string; count: number; students: number }>;
}

function CourseStats({
  courseId,
  lessonTitles,
}: {
  courseId: string;
  lessonTitles: Map<string, string>;
}) {
  const { authedApi } = useAuth();
  const [stats, setStats] = useState<Stats | null | 'error'>(null);
  const [faq, setFaq] = useState<Faq | null | 'error'>(null);
  useEffect(() => {
    authedApi<Stats>(`/api/progress/teacher/courses/${courseId}/stats`).then(setStats, () =>
      setStats('error'),
    );
    authedApi<Faq>(`/api/ai-assistant/teacher/courses/${courseId}/frequent-questions`).then(
      setFaq,
      () => setFaq('error'),
    );
  }, [authedApi, courseId]);
  return (
    <section aria-labelledby="estadisticas" className="space-y-4">
      <h2 id="estadisticas" className="text-2xl font-bold">
        Avance de tus estudiantes
      </h2>
      <p className="text-sm text-muted">Cifras agregadas: no se muestran nombres de estudiantes.</p>
      {stats === null ? (
        <p role="status">Cargando estadísticas…</p>
      ) : stats === 'error' ? (
        <Alert kind="info">
          Las estadísticas estarán disponibles cuando el curso esté publicado y tenga estudiantes.
        </Alert>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ['Inscritos', stats.enrolled],
              ['Empezaron', stats.learners],
              ['Terminaron el curso', stats.completedCourse],
              ['Avance medio', `${stats.averageProgressPct} %`],
            ].map(([k, val]) => (
              <div
                key={String(k)}
                className="rounded-card border border-line bg-surface shadow-card p-3"
              >
                <dt className="text-sm text-muted">{k}</dt>
                <dd className="text-2xl font-bold">{val}</dd>
              </div>
            ))}
          </dl>
          <table className="w-full rounded-card border border-line bg-surface shadow-card text-left">
            <caption className="p-3 text-left font-semibold">Avance por clase</caption>
            <thead className="bg-surface-2">
              <tr>
                <th scope="col" className="p-2">
                  Clase
                </th>
                <th scope="col" className="p-2">
                  La empezaron
                </th>
                <th scope="col" className="p-2">
                  La completaron
                </th>
              </tr>
            </thead>
            <tbody>
              {stats.lessons.map((l) => (
                <tr key={l.lessonId} className="border-t border-line">
                  <th scope="row" className="p-2 font-normal">
                    {l.position}. {lessonTitles.get(l.lessonId) ?? 'Clase'}
                  </th>
                  <td className="p-2">{l.started}</td>
                  <td className="p-2">{l.completed}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <h3 className="text-xl font-bold">Preguntas frecuentes al asistente</h3>
      {faq === null ? (
        <p role="status">Cargando…</p>
      ) : faq === 'error' ? (
        <Alert kind="info">No pudimos cargar las preguntas frecuentes ahora.</Alert>
      ) : faq.items.length === 0 ? (
        <p>
          Aún no hay preguntas repetidas por varios estudiantes en los últimos {faq.windowDays}{' '}
          días.
        </p>
      ) : (
        <ol className="space-y-2">
          {faq.items.map((q) => (
            <li
              key={`${q.lessonId}-${q.question}`}
              className="rounded-card border border-line bg-surface shadow-card p-3"
            >
              <p className="font-semibold">{q.question}</p>
              <p className="text-sm text-muted">
                {q.students} estudiantes · {q.count} veces · clase «
                {lessonTitles.get(q.lessonId) ?? 'Clase'}»
              </p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export function CourseEditor({ courseId }: { courseId: string }) {
  const { authedApi } = useAuth();
  const cats = useCategories();
  const [course, setCourse] = useState<Managed | null>(null);
  const [loadError, setLoadError] = useState('');
  const [v, setV] = useState<CourseFormValues>(emptyForm);
  const [draft, setDraft] = useState<SectionDraft[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [syllabusIssues, setSyllabusIssues] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error' | 'info'; text: string } | null>(
    null,
  );
  let keyN = 0;

  const apply = useCallback((c: Managed) => {
    setCourse(c);
    setV({
      title: c.title,
      description: c.description,
      categoryId: c.category.id,
      modality: c.modality,
      price: c.priceCents ? String(c.priceCents / 100) : '',
      start: isoToLocalInput(c.accessWindow?.start),
      end: isoToLocalInput(c.accessWindow?.end),
      minPct: String(c.accessWindow?.minProgressPct ?? 80),
    });
    setDraft(toDraft(c.sections));
  }, []);
  const load = useCallback(() => {
    authedApi<Managed>(`/api/catalog/teacher/courses/${courseId}`).then(apply, (e: unknown) =>
      setLoadError(message(e)),
    );
  }, [authedApi, courseId, apply]);
  useEffect(load, [load]);
  const captions = useCourseCaptions(courseId, authedApi);

  const guarded = async (fn: () => Promise<void>) => {
    setNotice(null);
    try {
      await fn();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'EDIT_CONFLICT') {
        setNotice({
          kind: 'error',
          text: 'El curso cambió mientras lo editabas. Lo que escribiste sigue en pantalla; pulsa «Recargar el curso» para ver la versión nueva.',
        });
      } else {
        setErrors(fieldErrors(err));
        setNotice({ kind: 'error', text: message(err) });
      }
    }
  };

  if (loadError) return <Alert kind="error">{loadError}</Alert>;
  if (!course) return <p role="status">Cargando el curso…</p>;
  const editable = course.status !== 'in_review' && course.draft?.status !== 'in_review';
  const lessonTitles = new Map(
    course.sections.flatMap((s) => s.lessons.map((l) => [l.id, l.title] as const)),
  );

  const saveData = (e: FormEvent) => {
    e.preventDefault();
    return guarded(async () => {
      setErrors({});
      const next = await authedApi<Managed>(`/api/catalog/teacher/courses/${course.id}`, {
        method: 'PATCH',
        json: { version: course.version, ...toApiBody(v) },
      });
      apply(next);
      setNotice({
        kind: 'ok',
        text: isLive(next.status)
          ? 'Guardado en el borrador. Los alumnos verán los cambios cuando la Dirección los apruebe.'
          : 'Datos guardados.',
      });
    });
  };
  const saveSyllabus = () =>
    guarded(async () => {
      const input = toSyllabusInput(draft);
      if ('issues' in input) {
        setSyllabusIssues(Object.fromEntries(input.issues.map((i) => [i.campo, i.motivo])));
        setNotice({ kind: 'error', text: 'Revisa los campos marcados del temario.' });
        return;
      }
      setSyllabusIssues({});
      const next = await authedApi<Managed>(`/api/catalog/teacher/courses/${course.id}/syllabus`, {
        method: 'PUT',
        json: { version: course.version, sections: input.sections },
      });
      apply(next);
      setNotice({
        kind: 'ok',
        text: `${isLive(next.status) ? 'Temario guardado en el borrador' : 'Temario guardado'}. Duración total: ${formatDuration(next.durationSeconds)}.`,
      });
    });
  const action = (path: 'submit' | 'withdraw', okText: string) =>
    guarded(async () => {
      const next = await authedApi<Managed>(`/api/catalog/teacher/courses/${course.id}/${path}`, {
        method: 'POST',
      });
      apply(next);
      // Spec 015 (FR-028): avisa, no impide el envío
      const missing = path === 'submit' ? (next.lessonsWithoutVideo ?? 0) : 0;
      setNotice({
        kind: 'ok',
        text:
          missing > 0
            ? `${okText} Aviso: ${missing === 1 ? '1 clase no tiene' : `${missing} clases no tienen`} video listo.`
            : okText,
      });
    });

  const discard = () =>
    guarded(async () => {
      if (!window.confirm('¿Descartar el borrador? Se pierden los cambios y los videos nuevos.'))
        return;
      await authedApi(`/api/catalog/teacher/courses/${course.id}/draft`, { method: 'DELETE' });
      await load();
      setNotice({ kind: 'ok', text: 'Borrador descartado. El curso queda como está publicado.' });
    });

  const updateSection = (i: number, patch: Partial<SectionDraft>) =>
    setDraft((d) => d.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const updateLesson = (i: number, j: number, patch: Partial<SectionDraft['lessons'][number]>) =>
    setDraft((d) =>
      d.map((s, a) =>
        a === i
          ? { ...s, lessons: s.lessons.map((l, b) => (b === j ? { ...l, ...patch } : l)) }
          : s,
      ),
    );

  return (
    <div className="space-y-10">
      <div>
        <nav aria-label="Ruta de navegación" className="text-sm">
          <Link href="/docente">Mis cursos como docente</Link>
        </nav>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <PageTitle>{course.title}</PageTitle>
          <StatusBadge status={course.status} />
        </div>
        {course.status === 'rejected' && course.rejectionReason ? (
          <div className="mt-3">
            <Alert kind="error">
              <strong>La Dirección rechazó el curso.</strong> Motivo: {course.rejectionReason}
            </Alert>
          </div>
        ) : null}
        <div className="mt-3">
          <DraftBanner
            course={course}
            onSubmit={() =>
              action('submit', 'Cambios enviados a revisión. La Dirección los evaluará.')
            }
            onWithdraw={() => action('withdraw', 'Cambios retirados de la revisión.')}
            onDiscard={discard}
          />
        </div>
        {course.pendingChange ? (
          <div className="mt-3">
            <Alert kind="info">
              Hay un cambio sensible pendiente de autorización (enviado el{' '}
              {formatDateTime(course.pendingChange.submittedAt)}). Mientras tanto el curso conserva
              los valores anteriores.
            </Alert>
          </div>
        ) : null}
        {notice ? (
          <div className="mt-3">
            <Alert kind={notice.kind}>
              {notice.text}{' '}
              {notice.kind === 'error' && notice.text.includes('Recargar') ? (
                <button type="button" className="font-semibold underline" onClick={load}>
                  Recargar el curso
                </button>
              ) : null}
            </Alert>
          </div>
        ) : null}
        <div className="mt-4 flex flex-wrap gap-3">
          {course.status === 'draft' || course.status === 'rejected' ? (
            <Button
              type="button"
              onClick={() => action('submit', 'Enviado a revisión. La Dirección lo evaluará.')}
            >
              Enviar a revisión
            </Button>
          ) : null}
          {course.status === 'in_review' || (course.pendingChange && !course.draft) ? (
            <button
              type="button"
              className={secondaryButtonClass}
              onClick={() => action('withdraw', 'Retirado de la revisión.')}
            >
              Retirar de la revisión
            </button>
          ) : null}
          {isLive(course.status) ? (
            <Link
              href={`/cursos/${course.slug}`}
              className={`${secondaryButtonClass} no-underline`}
            >
              Ver el curso publicado
            </Link>
          ) : null}
        </div>
        {!editable ? (
          <p className="mt-3 text-sm text-muted">
            Mientras está en revisión no se puede editar. Retíralo de la revisión para seguir
            editando.
          </p>
        ) : null}
      </div>

      <section aria-labelledby="datos">
        <h2 id="datos" className="text-2xl font-bold">
          Datos del curso
        </h2>
        <form
          onSubmit={saveData}
          noValidate
          className="mt-4 max-w-2xl space-y-4"
          aria-label="Datos del curso"
        >
          <fieldset disabled={!editable} className="space-y-4">
            <CourseFields
              v={v}
              set={(p) => setV((x) => ({ ...x, ...p }))}
              errors={errors}
              cats={cats}
            />
          </fieldset>
          <Button type="submit" disabled={!editable}>
            Guardar los datos
          </Button>
        </form>
      </section>

      <section aria-labelledby="temario">
        <h2 id="temario" className="text-2xl font-bold">
          Temario
        </h2>
        <p className="mt-1 text-sm text-muted">
          Duración total: {formatDuration(course.durationSeconds)}. Las duraciones se escriben en
          minutos.
        </p>
        <div className="mt-4 space-y-4">
          {draft.map((s, i) => (
            <fieldset
              key={s.key}
              disabled={!editable}
              className="space-y-3 rounded-card border border-line bg-surface shadow-card p-4"
            >
              <legend className="px-1 text-lg font-bold">Sección {i + 1}</legend>
              <Field
                id={`s-${i}-title`}
                name={`s-${i}-title`}
                label="Título de la sección"
                value={s.title}
                onChange={(e) => updateSection(i, { title: e.target.value })}
                error={syllabusIssues[`sections.${i}.title`]}
              />
              <ul className="space-y-3">
                {s.lessons.map((l, j) => (
                  <li
                    key={l.key}
                    className="grid gap-3 rounded-btn bg-surface-2 p-3 sm:grid-cols-[1fr_8rem]"
                  >
                    <Field
                      id={`l-${i}-${j}-title`}
                      name={`l-${i}-${j}-title`}
                      label={`Clase ${j + 1}`}
                      value={l.title}
                      onChange={(e) => updateLesson(i, j, { title: e.target.value })}
                      error={syllabusIssues[`sections.${i}.lessons.${j}.title`]}
                    />
                    <Field
                      id={`l-${i}-${j}-min`}
                      name={`l-${i}-${j}-min`}
                      label="Minutos"
                      inputMode="decimal"
                      value={l.minutes}
                      onChange={(e) => updateLesson(i, j, { minutes: e.target.value })}
                      error={syllabusIssues[`sections.${i}.lessons.${j}.minutes`]}
                    />
                    <div className="flex flex-wrap gap-2 sm:col-span-2">
                      <button
                        type="button"
                        className={secondaryButtonClass}
                        disabled={j === 0}
                        onClick={() => updateSection(i, { lessons: moveItem(s.lessons, j, -1) })}
                        aria-label={`Subir la clase ${j + 1} de la sección ${i + 1}`}
                      >
                        Subir
                      </button>
                      <button
                        type="button"
                        className={secondaryButtonClass}
                        disabled={j === s.lessons.length - 1}
                        onClick={() => updateSection(i, { lessons: moveItem(s.lessons, j, 1) })}
                        aria-label={`Bajar la clase ${j + 1} de la sección ${i + 1}`}
                      >
                        Bajar
                      </button>
                      <button
                        type="button"
                        className={secondaryButtonClass}
                        onClick={() =>
                          updateSection(i, { lessons: s.lessons.filter((_, b) => b !== j) })
                        }
                        aria-label={`Quitar la clase ${j + 1} de la sección ${i + 1}`}
                      >
                        Quitar
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={secondaryButtonClass}
                  onClick={() =>
                    updateSection(i, {
                      lessons: [
                        ...s.lessons,
                        { key: `n${Date.now()}${keyN++}`, title: '', minutes: '10' },
                      ],
                    })
                  }
                >
                  Agregar una clase a la sección {i + 1}
                </button>
                <button
                  type="button"
                  className={secondaryButtonClass}
                  disabled={i === 0}
                  onClick={() => setDraft((d) => moveItem(d, i, -1))}
                  aria-label={`Subir sección ${i + 1}`}
                >
                  Subir sección
                </button>
                <button
                  type="button"
                  className={secondaryButtonClass}
                  disabled={i === draft.length - 1}
                  onClick={() => setDraft((d) => moveItem(d, i, 1))}
                  aria-label={`Bajar sección ${i + 1}`}
                >
                  Bajar sección
                </button>
                <button
                  type="button"
                  className={secondaryButtonClass}
                  onClick={() => setDraft((d) => d.filter((_, a) => a !== i))}
                  aria-label={`Quitar sección ${i + 1}`}
                >
                  Quitar sección
                </button>
              </div>
            </fieldset>
          ))}
        </div>
        <div className="mt-4 flex flex-wrap gap-3">
          <button
            type="button"
            className={secondaryButtonClass}
            disabled={!editable}
            onClick={() =>
              setDraft((d) => [...d, { key: `ns${Date.now()}${keyN++}`, title: '', lessons: [] }])
            }
          >
            Agregar una sección
          </button>
          <Button type="button" onClick={saveSyllabus} disabled={!editable}>
            Guardar el temario
          </Button>
        </div>
      </section>

      <LessonVideos
        courseId={course.id}
        lessons={course.sections.flatMap((s) =>
          s.lessons.map((l) => ({ id: l.id, title: l.title })),
        )}
        authedApi={authedApi}
        viewHref={
          course.status === 'published'
            ? (id) => `/aprender/${encodeURIComponent(course.slug)}?clase=${encodeURIComponent(id)}`
            : undefined
        }
        extra={(lessonId, view) =>
          view?.video.status === 'ready' ? (
            <LessonCaptions
              courseId={course.id}
              lesson={{ id: lessonId, title: lessonTitles.get(lessonId) ?? '' }}
              view={captions.byLesson[lessonId]}
              authedApi={authedApi}
              onChanged={captions.reload}
            />
          ) : null
        }
      />

      {course.status === 'published' ? (
        <CourseStats courseId={course.id} lessonTitles={lessonTitles} />
      ) : null}
    </div>
  );
}
