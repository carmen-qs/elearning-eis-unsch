import type { ComponentPropsWithoutRef, ReactNode } from 'react';

export const buttonClass =
  'inline-flex min-h-11 items-center justify-center rounded-md bg-[var(--brand)] px-5 py-2 text-base font-semibold text-white hover:bg-blue-900 disabled:cursor-not-allowed disabled:opacity-60';
export const secondaryButtonClass =
  'inline-flex min-h-11 items-center justify-center rounded-md border border-[var(--brand)] bg-white px-5 py-2 text-base font-semibold text-[var(--brand)] hover:bg-[var(--brand-soft)]';

export function Button({ className = '', ...p }: ComponentPropsWithoutRef<'button'>) {
  return <button {...p} className={`${buttonClass} ${className}`} />;
}

/** Aviso para lectores de pantalla: `role="alert"` para errores, `role="status"` para confirmaciones. */
export function Alert({
  kind,
  children,
  id,
}: {
  kind: 'error' | 'ok' | 'info';
  children: ReactNode;
  id?: string;
}) {
  const style =
    kind === 'error'
      ? 'border-red-700 bg-red-50 text-red-900'
      : kind === 'ok'
        ? 'border-green-700 bg-green-50 text-green-900'
        : 'border-blue-700 bg-blue-50 text-blue-900';
  return (
    <div
      id={id}
      role={kind === 'error' ? 'alert' : 'status'}
      className={`rounded-md border-l-4 p-4 text-base ${style}`}
    >
      {children}
    </div>
  );
}

interface FieldProps extends Omit<ComponentPropsWithoutRef<'input'>, 'id' | 'name'> {
  id: string;
  name: string;
  label: string;
  hint?: string;
  error?: string | undefined;
}

/** Campo con etiqueta visible, ayuda y error asociados (`aria-describedby`, `aria-invalid`). */
export function Field({ id, label, hint, error, className = '', ...input }: FieldProps) {
  const describedBy =
    [hint ? `${id}-hint` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ') || undefined;
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-base font-semibold">
        {label}
      </label>
      {hint ? (
        <p id={`${id}-hint`} className="text-sm text-[var(--muted)]">
          {hint}
        </p>
      ) : null}
      <input
        id={id}
        {...input}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className={`block min-h-11 w-full rounded-md border border-slate-500 bg-white px-3 py-2 text-base ${error ? 'border-red-700' : ''} ${className}`}
      />
      {error ? (
        <p id={`${id}-error`} className="text-sm font-medium text-[var(--danger)]">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function PageTitle({ children, id }: { children: ReactNode; id?: string }) {
  return (
    <h1 id={id} className="text-3xl font-bold tracking-tight">
      {children}
    </h1>
  );
}
