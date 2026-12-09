'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import { ThemeToggle } from './ThemeToggle';
import { buttonClass, secondaryButtonClass } from './ui';

function Logo() {
  return (
    <svg viewBox="0 0 32 32" className="h-8 w-8 shrink-0" aria-hidden="true">
      <rect width="32" height="32" rx="9" fill="var(--primary)" />
      <circle cx="25" cy="7" r="4" fill="var(--coral)" />
      <circle cx="7" cy="26" r="3" fill="var(--amber)" />
      <path
        d="M9 11.5 16 8l7 3.5-7 3.5-7-3.5Zm2.5 2.6v4.2c0 1.6 2 2.9 4.5 2.9s4.5-1.3 4.5-2.9v-4.2"
        fill="none"
        stroke="var(--on-primary)"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Header() {
  const { status, user, logout } = useAuth();
  const router = useRouter();
  const path = usePathname();
  const link = (href: string, label: string) => {
    const current = path === href || (href !== '/' && path.startsWith(href));
    return (
      <Link
        href={href}
        aria-current={current ? 'page' : undefined}
        className={`inline-flex min-h-11 items-center rounded-btn px-3 font-semibold no-underline ${
          current ? 'bg-primary-soft text-link' : 'text-ink hover:bg-surface-2'
        }`}
      >
        {label}
      </Link>
    );
  };
  return (
    <header className="sticky top-0 z-20 border-b border-line bg-surface/95 backdrop-blur">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2">
        <Link
          href="/"
          className="mr-2 inline-flex min-h-11 items-center gap-2 font-heading text-lg font-extrabold text-ink no-underline"
        >
          <Logo />
          <span>
            EIS-UNSCH <span className="font-semibold text-muted">Cursos</span>
          </span>
        </Link>
        <nav aria-label="Principal" className="flex flex-wrap items-center gap-1">
          {link('/cursos', 'Cursos')}
          {status === 'authenticated' ? (
            <>
              {link('/mis-cursos', 'Mis cursos')}
              {link('/mis-compras', 'Mis compras')}
              {link('/mis-certificados', 'Mis certificados')}
            </>
          ) : null}
          {user?.role === 'teacher' || user?.role === 'director'
            ? link('/docente', 'Docente')
            : null}
          {user?.role === 'director' ? link('/direccion', 'Dirección') : null}
          {link('/verificar', 'Verificar certificado')}
        </nav>
        <div className="ml-auto flex flex-wrap items-center gap-2" aria-live="polite">
          <ThemeToggle />
          {status === 'loading' ? (
            <span className="text-sm text-muted">Cargando sesión…</span>
          ) : status === 'authenticated' && user ? (
            <>
              <span className="text-sm">
                Hola, <strong>{user.name}</strong>
              </span>
              <button
                type="button"
                className={secondaryButtonClass}
                onClick={async () => {
                  await logout();
                  router.push('/');
                }}
              >
                Salir
              </button>
            </>
          ) : (
            <>
              {link('/ingresar', 'Ingresar')}
              <Link href="/registro" className={buttonClass}>
                Crear cuenta
              </Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
