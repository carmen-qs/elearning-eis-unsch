import Link from 'next/link';
import { buttonClass } from './ui';

/** Estado de error con salida: mensaje claro y una acción (reintentar). */
export function ErrorState({
  message,
  retryHref,
}: {
  message?: string | undefined;
  retryHref: string;
}) {
  return (
    <div role="alert" className="rounded-lg border border-danger-ink bg-danger p-6 text-danger-ink">
      <h2 className="text-xl font-bold">No pudimos cargar esta información</h2>
      <p className="mt-2">
        {message ??
          'Ocurrió un problema al consultar el servidor. Inténtalo de nuevo en unos minutos.'}
      </p>
      <Link href={retryHref} className={`${buttonClass} mt-4 no-underline !text-on-primary`}>
        Reintentar
      </Link>
    </div>
  );
}
