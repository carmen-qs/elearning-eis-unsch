'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiError, fieldErrors } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatDateTime } from '@/lib/format';
import { DirectorNav } from './DirectorPages';
import type { TeacherApplication } from './TeachApply';
import {
  Alert,
  Badge,
  Button,
  Field,
  PageTitle,
  secondaryButtonClass,
  selectClass,
  type BadgeTone,
} from './ui';

interface Invitation {
  id: string;
  name: string;
  email: string;
  status: 'pending' | 'accepted' | 'revoked' | 'expired';
  expiresAt: string;
  resendCount: number;
  lastSentAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}
interface Teacher {
  id: string;
  name: string;
  email: string;
  since: string;
}
interface ActiveCourse {
  id: string;
  title: string;
  status: string;
}

const INV_STATUS: Record<Invitation['status'], [string, BadgeTone]> = {
  pending: ['Pendiente', 'info'],
  accepted: ['Aceptada', 'ok'],
  revoked: ['Revocada', 'danger'],
  expired: ['Vencida', 'warn'],
};
const COURSE_STATUS: Record<string, string> = {
  published: 'Publicado',
  in_review: 'En revisión',
  coming_soon: 'Próximamente',
};
const message = (err: unknown) =>
  err instanceof ApiError ? err.message : 'Ocurrió un error inesperado. Inténtalo de nuevo.';

interface OnboardingEvent {
  id: string;
  type: string;
  actor: { id: string; name: string } | null;
  target: { id: string; name: string; email: string } | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}
interface AuditItem {
  id: string;
  action: string;
  actorId: string;
  courseId: string | null;
  courseTitle: string | null;
  before: unknown;
  after: unknown;
  createdAt: string;
}
const EVENT_LABEL: Record<string, string> = {
  'teacher_application.submitted': 'Postulación enviada',
  'teacher_application.approved': 'Postulación aprobada',
  'teacher_application.rejected': 'Postulación rechazada',
  'teacher_invitation.created': 'Invitación enviada',
  'teacher_invitation.resent': 'Invitación reenviada',
  'teacher_invitation.revoked': 'Invitación revocada',
  'teacher_invitation.accepted': 'Invitación aceptada',
  'teacher_invitation.expired': 'Invitación vencida',
  'teacher_role.removed': 'Rol Docente quitado',
};
const AUDIT_LABEL: Record<string, string> = {
  'course.approved': 'Curso publicado',
  'course.rejected': 'Curso rechazado',
  'course.change_approved': 'Cambios aprobados',
  'course.change_rejected': 'Cambios rechazados',
  'course.transferred': 'Curso transferido',
  'course.status_changed': 'Estado cambiado',
  'course.retired': 'Curso retirado',
};

/** Spec 017 (US4, FR-023): historial de incorporación (auth) y de cursos (catalog). */
function History() {
  const { authedApi } = useAuth();
  const [view, setView] = useState<'people' | 'courses'>('people');
  const [type, setType] = useState('');
  const [events, setEvents] = useState<OnboardingEvent[] | null>(null);
  const [audit, setAudit] = useState<AuditItem[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    setError('');
    if (view === 'people') {
      setEvents(null);
      authedApi<{ items: OnboardingEvent[] }>(
        `/api/auth/director/onboarding-events?limit=50${type ? `&type=${encodeURIComponent(type)}` : ''}`,
      )
        .then((r) => setEvents(r.items))
        .catch((e: unknown) => setError(message(e)));
    } else {
      setAudit(null);
      authedApi<{ items: AuditItem[] }>(
        `/api/catalog/director/audit?limit=50${type ? `&action=${encodeURIComponent(type)}` : ''}`,
      )
        .then((r) => setAudit(r.items))
        .catch((e: unknown) => setError(message(e)));
    }
  }, [authedApi, view, type]);
  const labels = view === 'people' ? EVENT_LABEL : AUDIT_LABEL;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-4">
        <fieldset className="flex gap-2">
          <legend className="sr-only">Historial de</legend>
          {(
            [
              ['people', 'Docentes'],
              ['courses', 'Cursos'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={view === id}
              className={`inline-flex min-h-11 items-center rounded-btn border px-4 font-medium ${view === id ? 'border-primary bg-primary text-on-primary' : 'border-line bg-surface'}`}
              onClick={() => {
                setView(id);
                setType('');
              }}
            >
              {label}
            </button>
          ))}
        </fieldset>
        <div className="space-y-1">
          <label htmlFor="history-type" className="block font-medium">
            Tipo
          </label>
          <select
            id="history-type"
            className={selectClass}
            value={type}
            onChange={(e) => setType(e.target.value)}
          >
            <option value="">Todos</option>
            {Object.entries(labels).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </div>
      </div>
      {error ? <Alert kind="error">{error}</Alert> : null}
      {view === 'people' ? (
        events === null ? (
          error ? null : (
            <p role="status">Cargando el historial…</p>
          )
        ) : events.length === 0 ? (
          <p>No hay eventos.</p>
        ) : (
          <ul className="space-y-2" aria-label="Historial de docentes">
            {events.map((e) => (
              <li key={e.id} className="rounded-card border border-line bg-surface p-3">
                <p className="font-semibold">{EVENT_LABEL[e.type] ?? e.type}</p>
                <p className="text-sm text-muted">
                  {formatDateTime(e.createdAt)}
                  {e.actor ? ` · por ${e.actor.name}` : ''}
                  {e.target
                    ? ` · a ${e.target.name} (${e.target.email})`
                    : typeof e.metadata['email'] === 'string'
                      ? ` · a ${String(e.metadata['email'])}`
                      : ''}
                </p>
              </li>
            ))}
          </ul>
        )
      ) : audit === null ? (
        error ? null : (
          <p role="status">Cargando el historial…</p>
        )
      ) : audit.length === 0 ? (
        <p>No hay eventos.</p>
      ) : (
        <ul className="space-y-2" aria-label="Historial de cursos">
          {audit.map((a) => (
            <li key={a.id} className="rounded-card border border-line bg-surface p-3">
              <p className="font-semibold">
                {AUDIT_LABEL[a.action] ?? a.action}
                {a.courseTitle ? ` · ${a.courseTitle}` : ''}
              </p>
              <p className="text-sm text-muted">{formatDateTime(a.createdAt)}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type ApplicationWithUser = TeacherApplication & {
  user: { id: string; name: string; email: string };
};

/** Spec 017 (US1, FR-005): solicitudes pendientes, de la más antigua a la más reciente. */
function Applications() {
  const { authedApi } = useAuth();
  const [items, setItems] = useState<ApplicationWithUser[] | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState('');

  const load = useCallback(
    () =>
      authedApi<{ items: ApplicationWithUser[] }>(
        '/api/auth/director/teacher-applications?status=pending&limit=50',
      )
        .then((r) => setItems(r.items))
        .catch((e: unknown) => setNotice({ kind: 'error', text: message(e) })),
    [authedApi],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const approve = async (a: ApplicationWithUser) => {
    setNotice(null);
    try {
      await authedApi(`/api/auth/director/teacher-applications/${a.id}/approve`, {
        method: 'POST',
      });
      setNotice({ kind: 'ok', text: `${a.user.name} ahora es docente. Le avisamos por correo.` });
      await load();
    } catch (err) {
      setNotice({ kind: 'error', text: message(err) });
    }
  };
  const reject = async (a: ApplicationWithUser) => {
    setNotice(null);
    const r = reason.trim();
    if (r.length < 10 || r.length > 500) {
      setReasonError('El motivo debe tener entre 10 y 500 caracteres');
      document.getElementById(`reason-${a.id}`)?.focus();
      return;
    }
    try {
      await authedApi(`/api/auth/director/teacher-applications/${a.id}/reject`, {
        method: 'POST',
        json: { reason: r },
      });
      setNotice({
        kind: 'ok',
        text: `Solicitud de ${a.user.name} rechazada. Le enviamos el motivo.`,
      });
      setRejecting(null);
      setReason('');
      await load();
    } catch (err) {
      setNotice({ kind: 'error', text: message(err) });
    }
  };

  return (
    <div className="space-y-6">
      {notice ? <Alert kind={notice.kind}>{notice.text}</Alert> : null}
      {items === null ? (
        <p role="status">Cargando solicitudes…</p>
      ) : items.length === 0 ? (
        <p>No hay solicitudes pendientes.</p>
      ) : (
        <ul className="space-y-4" aria-label="Solicitudes pendientes">
          {items.map((a) => (
            <li key={a.id} className="space-y-3 rounded-card border border-line bg-surface p-4">
              <div>
                <p className="font-semibold">
                  {a.user.name} <span className="font-normal text-muted">· {a.user.email}</span>
                </p>
                <p className="text-sm text-muted">Enviada el {formatDateTime(a.createdAt)}</p>
              </div>
              <dl className="grid gap-2 sm:grid-cols-[12rem_1fr]">
                <dt className="font-medium">Especialidad</dt>
                <dd>{a.specialty}</dd>
                <dt className="font-medium">Presentación</dt>
                <dd className="whitespace-pre-line">{a.bio}</dd>
                <dt className="font-medium">Perfil</dt>
                <dd>
                  <a href={a.profileUrl} target="_blank" rel="noopener noreferrer nofollow">
                    {a.profileUrl}
                  </a>
                </dd>
                <dt className="font-medium">Curso propuesto</dt>
                <dd>
                  <strong>{a.proposedTitle}</strong>
                  <span className="block whitespace-pre-line">{a.proposedSummary}</span>
                </dd>
              </dl>
              {rejecting === a.id ? (
                <div className="space-y-2">
                  <Field
                    id={`reason-${a.id}`}
                    name="reason"
                    label="Motivo del rechazo"
                    hint="La persona lo verá y lo recibirá por correo (10 a 500 caracteres)."
                    value={reason}
                    error={reasonError || undefined}
                    onChange={(e) => {
                      setReason(e.target.value);
                      setReasonError('');
                    }}
                  />
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" onClick={() => reject(a)}>
                      Confirmar el rechazo
                    </Button>
                    <button
                      type="button"
                      className={secondaryButtonClass}
                      onClick={() => setRejecting(null)}
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <Button type="button" onClick={() => approve(a)}>
                    Aprobar <span className="sr-only">la solicitud de {a.user.name}</span>
                  </Button>
                  <button
                    type="button"
                    className={secondaryButtonClass}
                    onClick={() => {
                      setRejecting(a.id);
                      setReason('');
                      setReasonError('');
                    }}
                  >
                    Rechazar <span className="sr-only">la solicitud de {a.user.name}</span>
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

function Invitations() {
  const { authedApi } = useAuth();
  const [items, setItems] = useState<Invitation[] | null>(null);
  const [form, setForm] = useState({ name: '', email: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    () =>
      authedApi<{ items: Invitation[] }>('/api/auth/director/teacher-invitations?limit=50')
        .then((r) => setItems(r.items))
        .catch((e: unknown) => setNotice({ kind: 'error', text: message(e) })),
    [authedApi],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const invite = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    setErrors({});
    try {
      await authedApi('/api/auth/director/teacher-invitations', {
        method: 'POST',
        json: { name: form.name.trim(), email: form.email.trim() },
      });
      setNotice({ kind: 'ok', text: `Invitación enviada a ${form.email.trim()}.` });
      setForm({ name: '', email: '' });
      await load();
    } catch (err) {
      setErrors(fieldErrors(err));
      setNotice({ kind: 'error', text: message(err) });
    } finally {
      setBusy(false);
    }
  };
  const act = async (inv: Invitation, action: 'resend' | 'revoke') => {
    setNotice(null);
    try {
      await authedApi(`/api/auth/director/teacher-invitations/${inv.id}/${action}`, {
        method: 'POST',
      });
      setNotice({
        kind: 'ok',
        text:
          action === 'resend'
            ? `Invitación reenviada a ${inv.email}. El enlace anterior ya no sirve.`
            : `Invitación a ${inv.email} revocada.`,
      });
      await load();
    } catch (err) {
      setNotice({ kind: 'error', text: message(err) });
    }
  };

  return (
    <div className="space-y-6">
      <form
        onSubmit={invite}
        noValidate
        aria-label="Invitar a un docente"
        className="grid max-w-2xl gap-4 sm:grid-cols-2"
      >
        <Field
          id="inv-name"
          name="name"
          label="Nombre"
          value={form.name}
          error={errors['name']}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
        />
        <Field
          id="inv-email"
          name="email"
          label="Correo"
          type="email"
          value={form.email}
          error={errors['email']}
          onChange={(e) => setForm({ ...form, email: e.target.value })}
        />
        <div className="sm:col-span-2">
          <Button type="submit" disabled={busy}>
            Enviar invitación
          </Button>
        </div>
      </form>
      {notice ? <Alert kind={notice.kind}>{notice.text}</Alert> : null}
      {items === null ? (
        <p role="status">Cargando invitaciones…</p>
      ) : items.length === 0 ? (
        <p>Aún no hay invitaciones.</p>
      ) : (
        <ul className="space-y-3" aria-label="Invitaciones">
          {items.map((i) => {
            const [label, tone] = INV_STATUS[i.status];
            return (
              <li
                key={i.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-surface p-4"
              >
                <div>
                  <p className="font-semibold">
                    {i.name} <span className="font-normal text-muted">· {i.email}</span>
                  </p>
                  <p className="text-sm text-muted">
                    <Badge tone={tone}>{label}</Badge> Enviada el {formatDateTime(i.lastSentAt)}
                    {i.status === 'pending' ? ` · vence el ${formatDateTime(i.expiresAt)}` : ''}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {i.status === 'pending' || i.status === 'expired' ? (
                    <button
                      type="button"
                      className={secondaryButtonClass}
                      onClick={() => act(i, 'resend')}
                    >
                      Reenviar <span className="sr-only">la invitación a {i.email}</span>
                    </button>
                  ) : null}
                  {i.status === 'pending' ? (
                    <button
                      type="button"
                      className={secondaryButtonClass}
                      onClick={() => act(i, 'revoke')}
                    >
                      Revocar <span className="sr-only">la invitación a {i.email}</span>
                    </button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function Teachers() {
  const { authedApi } = useAuth();
  const [items, setItems] = useState<Teacher[] | null>(null);
  const [q, setQ] = useState('');
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [blocked, setBlocked] = useState<{ teacher: Teacher; courses: ActiveCourse[] } | null>(
    null,
  );
  const [confirming, setConfirming] = useState<string | null>(null);

  const load = useCallback(
    (query = '') =>
      authedApi<{ items: Teacher[] }>(
        `/api/auth/director/teachers?limit=50${query ? `&q=${encodeURIComponent(query)}` : ''}`,
      )
        .then((r) => setItems(r.items))
        .catch((e: unknown) => setNotice({ kind: 'error', text: message(e) })),
    [authedApi],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const remove = async (t: Teacher) => {
    setNotice(null);
    setBlocked(null);
    setConfirming(null);
    try {
      await authedApi(`/api/auth/director/teachers/${t.id}`, { method: 'DELETE' });
      setNotice({
        kind: 'ok',
        text: `${t.name} ya no es docente. Conserva sus compras y certificados.`,
      });
      await load(q);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'TEACHER_HAS_ACTIVE_COURSES') {
        const d = err.details as { courses?: ActiveCourse[] } | undefined;
        setBlocked({ teacher: t, courses: d?.courses ?? [] });
      } else setNotice({ kind: 'error', text: message(err) });
    }
  };

  return (
    <div className="space-y-6">
      <form
        role="search"
        className="flex max-w-xl flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void load(q.trim());
        }}
      >
        <Field
          id="teachers-q"
          name="q"
          label="Buscar por nombre o correo"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="min-w-64"
        />
        <Button type="submit">Buscar</Button>
      </form>
      {notice ? <Alert kind={notice.kind}>{notice.text}</Alert> : null}
      {blocked ? (
        <Alert kind="error">
          <p>
            <strong>No se puede quitar el rol a {blocked.teacher.name}:</strong> tiene cursos
            activos. Transfiérelos a otro docente o retíralos primero.
          </p>
          <ul className="mt-2 list-disc pl-6">
            {blocked.courses.map((c) => (
              <li key={c.id}>
                {c.title} ({COURSE_STATUS[c.status] ?? c.status})
              </li>
            ))}
          </ul>
        </Alert>
      ) : null}
      {items === null ? (
        <p role="status">Cargando docentes…</p>
      ) : items.length === 0 ? (
        <p>No hay docentes{q ? ' que coincidan con la búsqueda' : ''}.</p>
      ) : (
        <ul className="space-y-3" aria-label="Docentes">
          {items.map((t) => (
            <li
              key={t.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-surface p-4"
            >
              <div>
                <p className="font-semibold">{t.name}</p>
                <p className="text-sm text-muted">
                  {t.email} · Docente desde el {formatDateTime(t.since)}
                </p>
              </div>
              {confirming === t.id ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span>¿Quitar el rol Docente a {t.name}?</span>
                  <Button type="button" onClick={() => remove(t)}>
                    Sí, quitar el rol
                  </Button>
                  <button
                    type="button"
                    className={secondaryButtonClass}
                    onClick={() => setConfirming(null)}
                  >
                    Cancelar
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className={secondaryButtonClass}
                  onClick={() => setConfirming(t.id)}
                >
                  Quitar el rol <span className="sr-only">a {t.name}</span>
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Spec 017 (US1, US2): solicitudes, invitaciones y docentes de la Dirección. */
export function DirectorTeachers() {
  const [tab, setTab] = useState<'applications' | 'invitations' | 'teachers' | 'history'>(
    'applications',
  );
  const tabs = [
    ['applications', 'Solicitudes'],
    ['invitations', 'Invitaciones'],
    ['teachers', 'Docentes'],
    ['history', 'Historial'],
  ] as const;
  return (
    <div>
      <DirectorNav current="/direccion/docentes" />
      <PageTitle>Docentes</PageTitle>
      <div role="tablist" aria-label="Secciones de docentes" className="mt-4 flex flex-wrap gap-2">
        {tabs.map(([id, label]) => (
          <button
            key={id}
            id={`tab-${id}`}
            type="button"
            role="tab"
            aria-selected={tab === id}
            aria-controls={`panel-${id}`}
            className={`inline-flex min-h-11 items-center rounded-btn border px-4 font-medium ${tab === id ? 'border-primary bg-primary text-on-primary' : 'border-line bg-surface'}`}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <div id={`panel-${tab}`} role="tabpanel" aria-labelledby={`tab-${tab}`} className="mt-6">
        {tab === 'applications' ? (
          <Applications />
        ) : tab === 'invitations' ? (
          <Invitations />
        ) : tab === 'teachers' ? (
          <Teachers />
        ) : (
          <History />
        )}
      </div>
    </div>
  );
}
