'use client';

import { useAuth } from '@/lib/auth-context';
import { formatDateTime } from '@/lib/format';
import { Alert } from './ui';

/** Aviso de límite de sesiones (RF-03): al ingresar con 2 sesiones activas se cierra la más antigua. */
export function SessionNotice() {
  const { evictedOnLogin, clearEvicted } = useAuth();
  if (evictedOnLogin.length === 0) return null;
  return (
    <div className="mx-auto max-w-6xl px-4 pt-4">
      <Alert kind="info">
        <p>
          <strong>Cerramos tu sesión más antigua.</strong> Solo se permiten 2 dispositivos a la vez:{' '}
          {evictedOnLogin
            .map((s) => `«${s.device}» (iniciada el ${formatDateTime(s.createdAt)})`)
            .join(', ')}
          .
        </p>
        <button type="button" className="mt-2 font-semibold underline" onClick={clearEvicted}>
          Entendido
        </button>
      </Alert>
    </div>
  );
}
