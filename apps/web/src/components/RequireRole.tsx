'use client';

import type { ReactNode } from 'react';
import { useAuth } from '@/lib/auth-context';
import { RequireAuth } from './RequireAuth';
import { Alert } from './ui';

/**
 * Páginas por rol (DA-001): solo comodidad de interfaz; cada servicio vuelve a comprobar el rol y la propiedad
 * del recurso con el JWT, de modo que saltarse esta pantalla no concede nada.
 */
export function RequireRole({
  roles,
  children,
}: {
  roles: Array<'student' | 'teacher' | 'director'>;
  children: ReactNode;
}) {
  return (
    <RequireAuth>
      <RoleGate roles={roles}>{children}</RoleGate>
    </RequireAuth>
  );
}

function RoleGate({
  roles,
  children,
}: {
  roles: Array<'student' | 'teacher' | 'director'>;
  children: ReactNode;
}) {
  const { user } = useAuth();
  if (!user || !roles.includes(user.role)) {
    return (
      <Alert kind="error">
        <h1 className="text-xl font-bold">No tienes permiso para ver esta página</h1>
        <p className="mt-1">
          Esta sección es solo para{' '}
          {roles.includes('director') && !roles.includes('teacher')
            ? 'la Dirección de Escuela'
            : 'docentes y la Dirección de Escuela'}
          .
        </p>
      </Alert>
    );
  }
  return <>{children}</>;
}
