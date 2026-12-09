import type { ComponentPropsWithoutRef, ElementType, ReactNode } from 'react';
import Link from 'next/link';

// Componentes del sistema de diseño (spec 014, contracts/ui-components.md). Solo usan tokens.

const buttonBase =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-btn px-5 py-2 text-base font-semibold no-underline transition-colors disabled:cursor-not-allowed disabled:opacity-60';

export const buttonClass = `${buttonBase} bg-primary text-on-primary hover:bg-primary-hover shadow-sm`;
export const secondaryButtonClass = `${buttonBase} border border-primary bg-surface text-link hover:bg-primary-soft`;
export const accentButtonClass = `${buttonBase} bg-coral text-on-coral hover:bg-coral-hover`;
export const ghostButtonClass = `${buttonBase} text-link hover:bg-primary-soft`;

export type ButtonVariant = 'primary' | 'secondary' | 'accent' | 'ghost';
const VARIANTS: Record<ButtonVariant, string> = {
  primary: buttonClass,
  secondary: secondaryButtonClass,
  accent: accentButtonClass,
  ghost: ghostButtonClass,
};

export function Button({
  className = '',
  variant = 'primary',
  ...p
}: ComponentPropsWithoutRef<'button'> & { variant?: ButtonVariant }) {
  return <button {...p} className={`${VARIANTS[variant]} ${className}`} />;
}

/** Aviso para lectores de pantalla: `role="alert"` para errores, `role="status"` para el resto. */
export function Alert({
  kind,
  children,
  id,
  className = '',
}: {
  kind: 'error' | 'ok' | 'info' | 'warn';
  children: ReactNode;
  id?: string;
  className?: string;
}) {
  const style = {
    error: 'border-danger-ink bg-danger text-danger-ink',
    ok: 'border-ok-ink bg-ok text-ok-ink',
    info: 'border-info-ink bg-info text-info-ink',
    warn: 'border-warn-ink bg-warn text-warn-ink',
  }[kind];
  return (
    <div
      id={id}
      role={kind === 'error' ? 'alert' : 'status'}
      className={`rounded-btn border-l-4 p-4 text-base [&_a]:text-current ${style} ${className}`}
    >
      {children}
    </div>
  );
}

const control =
  'block min-h-11 w-full rounded-btn border bg-surface px-3 py-2 text-base text-ink placeholder:text-muted';

interface FieldProps extends Omit<ComponentPropsWithoutRef<'input'>, 'id' | 'name'> {
  id: string;
  name: string;
  label: string;
  hint?: string;
  error?: string | undefined;
}

function describedBy(id: string, hint?: string, error?: string) {
  return (
    [hint ? `${id}-hint` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ') || undefined
  );
}

function FieldFrame({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string | undefined;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-base font-semibold">
        {label}
      </label>
      {hint ? (
        <p id={`${id}-hint`} className="text-sm text-muted">
          {hint}
        </p>
      ) : null}
      {children}
      {error ? (
        <p id={`${id}-error`} className="text-sm font-medium text-danger-ink">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Campo con etiqueta visible, ayuda y error asociados (`aria-describedby`, `aria-invalid`). */
export function Field({ id, label, hint, error, className = '', ...input }: FieldProps) {
  return (
    <FieldFrame id={id} label={label} hint={hint} error={error}>
      <input
        id={id}
        {...input}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, hint, error)}
        className={`${control} ${error ? 'border-danger-ink' : 'border-field'} ${className}`}
      />
    </FieldFrame>
  );
}

/** Clases para un `<select>` o `<textarea>` sueltos con el estilo de los campos. */
export const selectClass = `${control} border-field`;
export const textAreaClass = `${control} border-field`;

export function PageTitle({ children, id }: { children: ReactNode; id?: string }) {
  return (
    <h1 id={id} className="font-heading text-3xl font-extrabold tracking-tight sm:text-4xl">
      {children}
    </h1>
  );
}

/** Superficie con esquinas de 22 px. */
export function Card<T extends ElementType = 'div'>({
  as,
  className = '',
  children,
  ...rest
}: { as?: T; className?: string; children: ReactNode } & Omit<
  ComponentPropsWithoutRef<T>,
  'as' | 'className' | 'children'
>) {
  const Tag = (as ?? 'div') as ElementType;
  return (
    <Tag
      {...rest}
      className={`rounded-card border border-line bg-surface shadow-card ${className}`}
    >
      {children}
    </Tag>
  );
}
export const cardClass = 'rounded-card border border-line bg-surface shadow-card';

/** Píldora enlazada (filtro de categoría, etc.). `selected` se anuncia con `aria-current`. */
export function Chip({
  href,
  selected = false,
  children,
  className = '',
}: {
  href: string;
  selected?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Link
      href={href}
      aria-current={selected ? 'true' : undefined}
      className={`inline-flex min-h-11 items-center gap-2 rounded-full border px-4 py-2 text-base font-semibold no-underline transition-colors ${
        selected
          ? 'border-primary bg-primary text-on-primary'
          : 'border-line bg-surface text-ink hover:border-primary hover:bg-primary-soft'
      } ${className}`}
    >
      {children}
    </Link>
  );
}

export type BadgeTone = 'ok' | 'warn' | 'danger' | 'info' | 'neutral';
export const badgeClass: Record<BadgeTone, string> = {
  ok: 'bg-ok text-ok-ink',
  warn: 'bg-warn text-warn-ink',
  danger: 'bg-danger text-danger-ink',
  info: 'bg-info text-info-ink',
  neutral: 'bg-surface-2 text-ink',
};

/** Etiqueta de estado (aprobado, pendiente, …). */
export function Badge({
  tone = 'neutral',
  children,
  className = '',
}: {
  tone?: BadgeTone;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-3 py-1 text-sm font-semibold ${badgeClass[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

/** Barra de progreso accesible con relleno verde. */
export function ProgressBar({
  value,
  label,
  className = '',
}: {
  value: number;
  label: string;
  className?: string;
}) {
  const v = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div
      role="progressbar"
      aria-valuenow={v}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
      className={`h-2.5 w-full overflow-hidden rounded-full bg-surface-2 ring-1 ring-line ${className}`}
    >
      <div className="h-full rounded-full bg-green" style={{ width: `${v}%` }} />
    </div>
  );
}
