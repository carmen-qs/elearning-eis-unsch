'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiError, fieldErrors } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatDateTime } from '@/lib/format';
import { Alert, Badge, Button, Field, textAreaClass } from './ui';

export interface TeacherApplication {
  id: string;
  status: 'pending' | 'approved' | 'rejected' | 'approved_by_invitation';
  specialty: string;
  bio: string;
  profileUrl: string;
  proposedTitle: string;
  proposedSummary: string;
  rejectionReason: string | null;
  decidedAt: string | null;
  createdAt: string;
}
interface Mine {
  application: TeacherApplication | null;
  canApplyAt: string | null;
}
const EMPTY = { specialty: '', bio: '', profileUrl: '', proposedTitle: '', proposedSummary: '' };
type Values = typeof EMPTY;

function Area({
  id,
  label,
  hint,
  error,
  value,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  error?: string | undefined;
  value: string;
  onChange(v: string): void;
}) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block font-medium">
        {label}
      </label>
      <p id={`${id}-hint`} className="text-sm text-muted">
        {hint}
      </p>
      <textarea
        id={id}
        name={id}
        rows={5}
        value={value}
        aria-invalid={error ? true : undefined}
        aria-describedby={`${id}-hint${error ? ` ${id}-error` : ''}`}
        className={textAreaClass}
        onChange={(e) => onChange(e.target.value)}
      />
      {error ? (
        <p id={`${id}-error`} className="text-sm font-medium text-danger-ink">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Spec 017 (US1): estado de la solicitud y formulario para postular. */
export function TeachApply() {
  const { status, user, authedApi } = useAuth();
  const [mine, setMine] = useState<Mine | null>(null);
  const [values, setValues] = useState<Values>(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    () =>
      authedApi<Mine>('/api/auth/teacher-applications/me')
        .then(setMine)
        .catch((e: unknown) =>
          setFormError(e instanceof ApiError ? e.message : 'No pudimos cargar tu solicitud.'),
        ),
    [authedApi],
  );
  useEffect(() => {
    if (status === 'authenticated' && user?.role === 'student') void load();
  }, [status, user, load]);

  if (status === 'loading') return <p role="status">Cargando…</p>;
  if (status === 'anonymous' || !user) {
    return (
      <div className="space-y-3">
        <p>Para postular necesitas una cuenta de la plataforma.</p>
        <div className="flex flex-wrap gap-4">
          <Link href="/ingresar?next=%2Fensena" className="font-semibold">
            Ingresar para postular
          </Link>
          <Link href="/registro" className="font-semibold">
            Crear una cuenta
          </Link>
        </div>
      </div>
    );
  }
  if (user.role !== 'student') {
    return (
      <Alert kind="ok">
        Tu cuenta ya es {user.role === 'teacher' ? 'docente' : 'de la Dirección'}.{' '}
        {user.role === 'teacher' ? <Link href="/docente">Ir a mi panel docente</Link> : null}
      </Alert>
    );
  }
  if (!mine)
    return formError ? (
      <Alert kind="error">{formError}</Alert>
    ) : (
      <p role="status">Cargando tu solicitud…</p>
    );

  const app = mine.application;
  if (app?.status === 'pending') {
    return (
      <Alert kind="info">
        <p>
          <strong>Tu solicitud está en revisión.</strong> La enviaste el{' '}
          {formatDateTime(app.createdAt)}. Te avisaremos por correo cuando la Dirección decida.
        </p>
        <p className="mt-1">Curso propuesto: {app.proposedTitle}</p>
      </Alert>
    );
  }
  if (app && (app.status === 'approved' || app.status === 'approved_by_invitation')) {
    return (
      <Alert kind="ok">
        Tu solicitud fue aprobada. Vuelve a ingresar para ver tu{' '}
        <Link href="/docente">panel docente</Link>.
      </Alert>
    );
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setFormError('');
    try {
      await authedApi('/api/auth/teacher-applications', {
        method: 'POST',
        json: Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.trim()])),
      });
      setValues(EMPTY);
      await load();
    } catch (err) {
      const fe = fieldErrors(err);
      setErrors(fe);
      setFormError(err instanceof ApiError ? err.message : 'Ocurrió un error inesperado.');
      const first = Object.keys(fe)[0];
      if (first) document.getElementById(`apply-${first}`)?.focus();
    } finally {
      setBusy(false);
    }
  };
  const set = (k: keyof Values) => (v: string) => setValues((x) => ({ ...x, [k]: v }));

  return (
    <div className="space-y-6">
      {app?.status === 'rejected' ? (
        <Alert kind="error">
          <p>
            <strong>La Dirección rechazó tu solicitud</strong>
            {app.decidedAt ? ` el ${formatDateTime(app.decidedAt)}` : ''}.
          </p>
          <p className="mt-1">Motivo: {app.rejectionReason}</p>
          {mine.canApplyAt ? (
            <p className="mt-1">
              Podrás volver a postular desde el {formatDateTime(mine.canApplyAt)}.
            </p>
          ) : null}
        </Alert>
      ) : null}
      {mine.canApplyAt ? null : (
        <form
          onSubmit={submit}
          noValidate
          className="max-w-2xl space-y-4"
          aria-label="Postular para enseñar"
        >
          {formError ? <Alert kind="error">{formError}</Alert> : null}
          <Field
            id="apply-specialty"
            name="specialty"
            label="Especialidad"
            hint="Entre 3 y 120 caracteres; por ejemplo, Bases de datos."
            value={values.specialty}
            error={errors['specialty']}
            onChange={(e) => set('specialty')(e.target.value)}
          />
          <Area
            id="apply-bio"
            label="Presentación"
            hint="Cuéntanos tu experiencia enseñando y en el tema (entre 50 y 2 000 caracteres)."
            value={values.bio}
            error={errors['bio']}
            onChange={set('bio')}
          />
          <Field
            id="apply-profileUrl"
            name="profileUrl"
            type="url"
            label="Enlace a tu CV o perfil profesional"
            hint="Debe empezar con https://"
            value={values.profileUrl}
            error={errors['profileUrl']}
            onChange={(e) => set('profileUrl')(e.target.value)}
          />
          <Field
            id="apply-proposedTitle"
            name="proposedTitle"
            label="Título del curso que propones"
            hint="Entre 5 y 120 caracteres."
            value={values.proposedTitle}
            error={errors['proposedTitle']}
            onChange={(e) => set('proposedTitle')(e.target.value)}
          />
          <Area
            id="apply-proposedSummary"
            label="Resumen del curso"
            hint="Qué aprenderán y para quién es (entre 20 y 1 000 caracteres)."
            value={values.proposedSummary}
            error={errors['proposedSummary']}
            onChange={set('proposedSummary')}
          />
          <Button type="submit" disabled={busy}>
            Enviar mi solicitud
          </Button>
        </form>
      )}
      {app?.status === 'rejected' && !mine.canApplyAt ? (
        <p className="text-sm text-muted">
          <Badge tone="info">Nueva solicitud</Badge> Ya puedes volver a postular.
        </p>
      ) : null}
    </div>
  );
}
