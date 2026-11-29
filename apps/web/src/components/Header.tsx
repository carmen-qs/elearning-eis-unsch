'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import { secondaryButtonClass } from './ui';

export function Header() {
  const { status, user, logout } = useAuth();
  const router = useRouter();
  const path = usePathname();
  const link = (href: string, label: string) => (
    <Link
      href={href}
      aria-current={path === href || (href !== '/' && path.startsWith(href)) ? 'page' : undefined}
      className="px-2 py-2 font-medium"
    >
      {label}
    </Link>
  );
  return (
    <header className="border-b border-[var(--line)] bg-white">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
        <Link href="/" className="text-lg font-bold no-underline">
          EIS-UNSCH <span className="font-normal">Cursos</span>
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
        <div className="ml-auto flex items-center gap-2" aria-live="polite">
          {status === 'loading' ? (
            <span className="text-sm text-[var(--muted)]">Cargando sesión…</span>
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
              <Link href="/registro" className={secondaryButtonClass + ' no-underline'}>
                Crear cuenta
              </Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
