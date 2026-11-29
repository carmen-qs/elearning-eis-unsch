'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, api, fieldErrors } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { safeNext } from '@/lib/safe-next';
import { Alert, Button, Field } from './ui';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const PASSWORD_MIN = 10;

type Errors = Record<string, string>;

function describe(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.retryAfterSeconds) {
      const min = Math.ceil(err.retryAfterSeconds / 60);
      return `${err.message} Podrás intentarlo de nuevo en ${min} ${min === 1 ? 'minuto' : 'minutos'}.`;
    }
    return err.message;
  }
  return 'Ocurrió un error inesperado. Inténtalo de nuevo.';
}

/** Reenvío del correo de verificación (límite de 3 por hora en el servidor). */
export function ResendVerification({ defaultEmail = '' }: { defaultEmail?: string }) {
  const [email, setEmail] = useState(defaultEmail);
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string | undefined>();

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!EMAIL_RE.test(email)) return setError('Escribe un correo válido');
    setError(undefined);
    setState('sending');
    try {
      await api('/api/auth/verify-email/resend', { method: 'POST', json: { email } });
      setState('sent');
    } catch (err) {
      setMessage(describe(err));
      setState('error');
    }
  }
  return (
    <form
      onSubmit={submit}
      noValidate
      className="space-y-3"
      aria-label="Reenviar el correo de verificación"
    >
      <Field
        id="resend-email"
        name="email"
        type="email"
        autoComplete="email"
        label="Tu correo"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        error={error}
      />
      <Button type="submit" disabled={state === 'sending'}>
        {state === 'sending' ? 'Enviando…' : 'Reenviar el correo de verificación'}
      </Button>
      {state === 'sent' ? (
        <Alert kind="ok">
          Si la cuenta existe y falta verificarla, te enviamos un nuevo enlace.
        </Alert>
      ) : null}
      {state === 'error' ? <Alert kind="error">{message}</Alert> : null}
    </form>
  );
}

export function RegisterForm() {
  const [values, setValues] = useState({ name: '', email: '', password: '' });
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState('');
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState(false);
  const set = (k: keyof typeof values) => (e: { target: { value: string } }) =>
    setValues((v) => ({ ...v, [k]: e.target.value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    const next: Errors = {};
    if (!values.name.trim()) next['name'] = 'Escribe tu nombre';
    if (values.name.length > 120) next['name'] = 'El nombre admite hasta 120 caracteres';
    if (!EMAIL_RE.test(values.email))
      next['email'] = 'Escribe un correo válido, por ejemplo nombre@unsch.edu.pe';
    if (values.password.length < PASSWORD_MIN)
      next['password'] = `La contraseña debe tener al menos ${PASSWORD_MIN} caracteres`;
    setErrors(next);
    setFormError('');
    if (Object.keys(next).length > 0) {
      document.getElementById(`reg-${Object.keys(next)[0]}`)?.focus();
      return;
    }
    setSending(true);
    try {
      await api('/api/auth/register', {
        method: 'POST',
        json: { name: values.name.trim(), email: values.email.trim(), password: values.password },
      });
      setDone(true);
    } catch (err) {
      const fe = fieldErrors(err);
      setErrors(fe);
      setFormError(Object.keys(fe).length > 0 ? 'Revisa los datos marcados.' : describe(err));
    } finally {
      setSending(false);
    }
  }

  if (done) {
    return (
      <div className="space-y-4">
        <Alert kind="ok">
          <strong>¡Cuenta creada!</strong> Te enviamos un correo a <strong>{values.email}</strong>{' '}
          con el enlace para verificarla. Revisa también la carpeta de spam.
        </Alert>
        <h2 className="text-xl font-bold">¿No te llegó el correo?</h2>
        <ResendVerification defaultEmail={values.email} />
      </div>
    );
  }
  return (
    <form onSubmit={submit} noValidate className="space-y-4" aria-label="Crear una cuenta">
      {formError ? <Alert kind="error">{formError}</Alert> : null}
      <Field
        id="reg-name"
        name="name"
        label="Nombre completo"
        autoComplete="name"
        required
        maxLength={120}
        value={values.name}
        onChange={set('name')}
        error={errors['name']}
      />
      <Field
        id="reg-email"
        name="email"
        type="email"
        label="Correo electrónico"
        autoComplete="email"
        required
        value={values.email}
        onChange={set('email')}
        error={errors['email']}
      />
      <Field
        id="reg-password"
        name="password"
        type="password"
        label="Contraseña"
        autoComplete="new-password"
        required
        hint={`Mínimo ${PASSWORD_MIN} caracteres.`}
        value={values.password}
        onChange={set('password')}
        error={errors['password']}
      />
      <Button type="submit" disabled={sending}>
        {sending ? 'Creando la cuenta…' : 'Crear cuenta'}
      </Button>
      <p>
        ¿Ya tienes cuenta? <Link href="/ingresar">Ingresa</Link>
      </p>
    </form>
  );
}

export function LoginForm({ next }: { next?: string | undefined }) {
  const { login, status, notice, dismissNotice } = useAuth();
  const router = useRouter();
  const target = safeNext(next, '/');
  const [values, setValues] = useState({ email: '', password: '' });
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (status === 'authenticated') router.replace(target);
  }, [status, router, target]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const nextErrors: Errors = {};
    if (!EMAIL_RE.test(values.email)) nextErrors['email'] = 'Escribe un correo válido';
    if (!values.password) nextErrors['password'] = 'Escribe tu contraseña';
    setErrors(nextErrors);
    setFormError('');
    if (Object.keys(nextErrors).length > 0) {
      document.getElementById(`login-${Object.keys(nextErrors)[0]}`)?.focus();
      return;
    }
    setSending(true);
    try {
      await login(values.email.trim(), values.password);
      router.replace(target);
    } catch (err) {
      setFormError(describe(err));
    } finally {
      setSending(false);
    }
  }
  return (
    <form onSubmit={submit} noValidate className="space-y-4" aria-label="Iniciar sesión">
      {notice ? (
        <Alert kind="info">
          {notice}{' '}
          <button type="button" className="font-semibold underline" onClick={dismissNotice}>
            Entendido
          </button>
        </Alert>
      ) : null}
      {formError ? <Alert kind="error">{formError}</Alert> : null}
      <Field
        id="login-email"
        name="email"
        type="email"
        label="Correo electrónico"
        autoComplete="email"
        required
        value={values.email}
        onChange={(e) => setValues((v) => ({ ...v, email: e.target.value }))}
        error={errors['email']}
      />
      <Field
        id="login-password"
        name="password"
        type="password"
        label="Contraseña"
        autoComplete="current-password"
        required
        value={values.password}
        onChange={(e) => setValues((v) => ({ ...v, password: e.target.value }))}
        error={errors['password']}
      />
      <Button type="submit" disabled={sending}>
        {sending ? 'Ingresando…' : 'Ingresar'}
      </Button>
      <p>
        <Link href="/recuperar">¿Olvidaste tu contraseña?</Link>
      </p>
      <p>
        ¿Aún no tienes cuenta? <Link href="/registro">Crea una</Link>
      </p>
    </form>
  );
}

export function VerifyEmail({ token }: { token?: string | undefined }) {
  const [state, setState] = useState<'loading' | 'ok' | 'expired' | 'error' | 'missing'>(
    token ? 'loading' : 'missing',
  );
  const [message, setMessage] = useState('');
  const started = useRef(false);

  useEffect(() => {
    if (!token || started.current) return;
    started.current = true;
    api('/api/auth/verify-email', { method: 'POST', json: { token } }).then(
      () => setState('ok'),
      (err: unknown) => {
        setMessage(describe(err));
        setState(err instanceof ApiError && err.status === 410 ? 'expired' : 'error');
      },
    );
  }, [token]);

  if (state === 'loading') return <p role="status">Verificando tu correo…</p>;
  if (state === 'ok') {
    return (
      <div className="space-y-3">
        <Alert kind="ok">
          <strong>¡Correo verificado!</strong> Tu cuenta ya está lista.
        </Alert>
        <Link href="/ingresar" className="inline-block font-semibold">
          Ingresar a mi cuenta
        </Link>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <Alert kind="error">
        {state === 'missing'
          ? 'El enlace de verificación está incompleto.'
          : state === 'expired'
            ? 'El enlace venció o ya se usó.'
            : message}
      </Alert>
      <h2 className="text-xl font-bold">Pide un enlace nuevo</h2>
      <ResendVerification />
    </div>
  );
}

export function ForgotForm() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [message, setMessage] = useState('');

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!EMAIL_RE.test(email)) return setError('Escribe un correo válido');
    setError(undefined);
    setState('sending');
    try {
      await api('/api/auth/password/forgot', { method: 'POST', json: { email: email.trim() } });
      setState('sent');
    } catch (err) {
      setMessage(describe(err));
      setState('error');
    }
  }
  return (
    <form onSubmit={submit} noValidate className="space-y-4" aria-label="Recuperar la contraseña">
      <Field
        id="forgot-email"
        name="email"
        type="email"
        label="Correo electrónico"
        autoComplete="email"
        required
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        error={error}
      />
      <Button type="submit" disabled={state === 'sending'}>
        {state === 'sending' ? 'Enviando…' : 'Enviarme el enlace'}
      </Button>
      {/* Misma respuesta exista o no la cuenta: no revela qué correos están registrados. */}
      {state === 'sent' ? (
        <Alert kind="ok">
          Si hay una cuenta con ese correo, te enviamos un enlace para crear una contraseña nueva.
        </Alert>
      ) : null}
      {state === 'error' ? <Alert kind="error">{message}</Alert> : null}
    </form>
  );
}

export function ResetForm({ token }: { token?: string | undefined }) {
  const [values, setValues] = useState({ password: '', confirm: '' });
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'ok'>('idle');

  if (!token) {
    return (
      <div className="space-y-3">
        <Alert kind="error">El enlace está incompleto.</Alert>
        <Link href="/recuperar">Pedir un enlace nuevo</Link>
      </div>
    );
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    const next: Errors = {};
    if (values.password.length < PASSWORD_MIN)
      next['password'] = `La contraseña debe tener al menos ${PASSWORD_MIN} caracteres`;
    if (values.confirm !== values.password) next['confirm'] = 'Las contraseñas no coinciden';
    setErrors(next);
    setFormError('');
    if (Object.keys(next).length > 0) {
      document.getElementById(`reset-${Object.keys(next)[0]}`)?.focus();
      return;
    }
    setState('sending');
    try {
      await api('/api/auth/password/reset', {
        method: 'POST',
        json: { token, password: values.password },
      });
      setState('ok');
    } catch (err) {
      const fe = fieldErrors(err);
      setErrors(fe);
      setFormError(
        err instanceof ApiError && err.status === 410
          ? 'El enlace venció o ya se usó. Pide uno nuevo.'
          : describe(err),
      );
      setState('idle');
    }
  }
  if (state === 'ok') {
    return (
      <div className="space-y-3">
        <Alert kind="ok">
          <strong>Contraseña actualizada.</strong> Ya puedes ingresar con la nueva.
        </Alert>
        <Link href="/ingresar" className="inline-block font-semibold">
          Ingresar
        </Link>
      </div>
    );
  }
  return (
    <form
      onSubmit={submit}
      noValidate
      className="space-y-4"
      aria-label="Crear una contraseña nueva"
    >
      {formError ? (
        <Alert kind="error">
          {formError}{' '}
          {formError.includes('venció') ? (
            <Link href="/recuperar">Pedir un enlace nuevo</Link>
          ) : null}
        </Alert>
      ) : null}
      <Field
        id="reset-password"
        name="password"
        type="password"
        label="Contraseña nueva"
        autoComplete="new-password"
        required
        hint={`Mínimo ${PASSWORD_MIN} caracteres.`}
        value={values.password}
        onChange={(e) => setValues((v) => ({ ...v, password: e.target.value }))}
        error={errors['password']}
      />
      <Field
        id="reset-confirm"
        name="confirm"
        type="password"
        label="Repite la contraseña"
        autoComplete="new-password"
        required
        value={values.confirm}
        onChange={(e) => setValues((v) => ({ ...v, confirm: e.target.value }))}
        error={errors['confirm']}
      />
      <Button type="submit" disabled={state === 'sending'}>
        {state === 'sending' ? 'Guardando…' : 'Guardar la contraseña'}
      </Button>
    </form>
  );
}
