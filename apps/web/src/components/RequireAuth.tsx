'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { useAuth } from '@/lib/auth-context';

/** Páginas que exigen sesión: sin ella llevan al ingreso y regresan al terminar (DA-005 de la spec 008). */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const router = useRouter();
  const path = usePathname();
  const qs = useSearchParams().toString();
  useEffect(() => {
    if (status === 'anonymous')
      router.replace(`/ingresar?next=${encodeURIComponent(qs ? `${path}?${qs}` : path)}`);
  }, [status, router, path, qs]);
  if (status !== 'authenticated') {
    return (
      <div role="status" aria-label="Cargando">
        <div className="skeleton h-8 w-1/2" aria-hidden="true" />
        <div className="skeleton mt-4 h-40 w-full" aria-hidden="true" />
        <span className="sr-only">Cargando…</span>
      </div>
    );
  }
  return <>{children}</>;
}
