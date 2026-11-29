'use client';

import { buttonClass } from '@/components/ui';

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div role="alert" className="rounded-lg border border-red-700 bg-red-50 p-6 text-red-900">
      <h1 className="text-2xl font-bold">Algo salió mal</h1>
      <p className="mt-2">
        No pudimos mostrar esta página. Inténtalo de nuevo; si el problema continúa, vuelve más
        tarde.
      </p>
      <button type="button" onClick={reset} className={`${buttonClass} mt-4`}>
        Reintentar
      </button>
    </div>
  );
}
