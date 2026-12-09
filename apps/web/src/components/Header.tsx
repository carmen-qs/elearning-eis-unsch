'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import { ThemeToggle } from './ThemeToggle';
import { buttonClass, secondaryButtonClass } from './ui';

function Logo() {
  return (
    <svg viewBox="0 0 40 40" className="h-10 w-10 shrink-0" aria-hidden="true">
      <circle cx="20" cy="20" r="18.5" fill="none" stroke="var(--gold)" strokeWidth="1.5" />
      <circle cx="20" cy="20" r="14.5" fill="none" stroke="var(--gold)" strokeOpacity="0.35" />
      <path
        d="M11 17.5 20 13l9 4.5-9 4.5-9-4.5Zm3.2 3.1v4.6c0 1.8 2.6 3.3 5.8 3.3s5.8-1.5 5.8-3.3v-4.6"
        fill="none"
        stroke="var(--gold)"
        strokeWidth="1.6"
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
          current ? 'bg-primary-soft text-link' : 'text-ink hover:text-link'
        }`}
      >
        {label}
      </Link>
    );
  };
  return (
    <header className="sticky top-0 z-20 border-b border-line bg-bg/85 backdrop-blur-md">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2">
        <Link
          href="/"
          className="mr-2 inline-flex min-h-11 items-center gap-3 text-ink no-underline"
        >
          <Logo />
          <span className="flex flex-col leading-none">
            <span className="font-heading text-xl font-bold tracking-wide">EIS-UNSCH</span>
            <span className="mt-1 text-[0.65rem] font-semibold uppercase tracking-[0.3em] text-link">
              Cursos
            </span>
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
