'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, api, fieldErrors } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatDateTime } from '@/lib/format';
import type { User } from '@/lib/types';
import { PASSWORD_MIN } from './AuthForms';
import { Alert, Button, Field } from './ui';

interface PublicInvitation {
  status: 'pending';
  name: string;
  emailMasked: string;
  hasAccount: boolean;
  expiresAt: string;
}
type Session = { accessToken: string; user: User };

/** Mensaje para un enlace que ya no sirve (spec 017, contracts/auth-onboarding.md). */
function linkProblem(err: unknown): string {
  if (!(err instanceof ApiError)) return 'Ocurrió un error inesperado. Inténtalo de nuevo.';
  switch (err.code) {
    case 'INVITATION_EXPIRED':
      return 'La invitación venció. Pide a la Dirección de Escuela que te la reenvíe.';
    case 'INVITATION_USED':
      return 'Esta invitación ya fue usada. Si eres tú, ingresa con tu cuenta.';
    case 'INVITATION_REVOKED':
      return 'La Dirección de Escuela revocó esta invitación.';
    case 'INVITATION_INVALID':
      return 'El enlace de invitación no es válido. Revisa que lo hayas copiado completo.';
    default:
      return err.message;
  }
}

/**
 * Spec 017 (US2): aceptar la invitación a ser docente. Sin cuenta se crea la contraseña; con cuenta hay que ingresar
 * con ese mismo correo y confirmar.
 */
export function InvitationAccept({ token }: { token: string }) {
  const router = useRouter();
  const { status, user, adoptSession, authedApi } = useAuth();
  const [inv, setInv] = useState<PublicInvitation | null>(null);
  const [problem, setProblem] = useState('');
  const [values, setValues] = useState({ name: '', password: '', confirm: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<PublicInvitation>(`/api/auth/invitations/${encodeURIComponent(token)}`)
      .then((r) => {
        setInv(r);
        setValues((v) => ({ ...v, name: r.name }));
      })
      .catch((err: unknown) => setProblem(linkProblem(err)));
  }, [token]);

  const done = (r: Session) => {
    adoptSession(r);
    router.push('/docente');
  };
  const fail = (err: unknown) => {
    setErrors(fieldErrors(err));
    setFormError(
      err instanceof ApiError && err.status === 410 ? linkProblem(err) : linkProblem(err),
    );
    setBusy(false);
  };

  const create = async (e: FormEvent) => {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (values.name.trim().length < 2) next['name'] = 'Escribe tu nombre (al menos 2 caracteres)';
    if (values.password.length < PASSWORD_MIN)
      next['password'] = `La contraseña debe tener al menos ${PASSWORD_MIN} caracteres`;
    if (values.confirm !== values.password) next['confirm'] = 'Las contraseñas no coinciden';
    setErrors(next);
    setFormError('');
    if (Object.keys(next).length > 0) {
      document.getElementById(`inv-${Object.keys(next)[0]}`)?.focus();
      return;
    }
    setBusy(true);
    try {
      done(
        await api<Session>(`/api/auth/invitations/${encodeURIComponent(token)}/accept`, {
          method: 'POST',
          credentials: 'same-origin',
          json: { name: values.name.trim(), password: values.password },
        }),
      );
    } catch (err) {
      fail(err);
    }
  };
  const confirm = async () => {
    setBusy(true);
    setFormError('');
    try {
      done(
        await authedApi<Session>(`/api/auth/invitations/${encodeURIComponent(token)}/accept`, {
          method: 'POST',
          credentials: 'same-origin',
          json: {},
        }),
      );
    } catch (err) {
      fail(err);
    }
  };

  if (problem) {
    return (
      <div className="space-y-3">
        <Alert kind="error">{problem}</Alert>
        <Link href="/ingresar">Ingresar</Link>
      </div>
    );
  }
  if (!inv || status === 'loading') return <p role="status">Cargando la invitación…</p>;

  const intro = (
    <p>
      Hola <strong>{inv.name}</strong>: la Dirección de Escuela te invita a ser docente con el
      correo <strong>{inv.emailMasked}</strong>. La invitación vence el{' '}
      {formatDateTime(inv.expiresAt)}.
    </p>
  );

  if (inv.hasAccount) {
    return (
      <div className="space-y-4">
        {intro}
        {formError ? <Alert kind="error">{formError}</Alert> : null}
        {status === 'authenticated' && user ? (
          <>
            <p>
              Ingresaste como <strong>{user.email}</strong>. Al confirmar, tu cuenta pasa a ser
              docente; conservas tus cursos, compras y certificados.
            </p>
            <Button type="button" disabled={busy} onClick={confirm}>
              Aceptar la invitación
            </Button>
          </>
        ) : (
          <>
            <p>Ese correo ya tiene una cuenta. Ingresa con ella para aceptar la invitación.</p>
            <Link
              href={`/ingresar?next=${encodeURIComponent(`/invitacion/${token}`)}`}
              className="inline-block font-semibold"
            >
              Ingresar para aceptar
            </Link>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {intro}
      {formError ? <Alert kind="error">{formError}</Alert> : null}
      <form onSubmit={create} noValidate className="space-y-4" aria-label="Crear tu cuenta docente">
        <Field
          id="inv-name"
          name="name"
          label="Tu nombre"
          autoComplete="name"
          value={values.name}
          error={errors['name']}
          onChange={(e) => setValues({ ...values, name: e.target.value })}
        />
        <Field
          id="inv-password"
          name="password"
          label="Contraseña"
          type="password"
          autoComplete="new-password"
          hint={`Al menos ${PASSWORD_MIN} caracteres.`}
          value={values.password}
          error={errors['password']}
          onChange={(e) => setValues({ ...values, password: e.target.value })}
        />
        <Field
          id="inv-confirm"
          name="confirm"
          label="Repite la contraseña"
          type="password"
          autoComplete="new-password"
          value={values.confirm}
          error={errors['confirm']}
          onChange={(e) => setValues({ ...values, confirm: e.target.value })}
        />
        <Button type="submit" disabled={busy}>
          Crear mi cuenta docente
        </Button>
      </form>
    </div>
  );
}
