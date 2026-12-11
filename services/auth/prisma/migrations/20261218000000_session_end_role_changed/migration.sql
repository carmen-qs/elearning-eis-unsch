-- Spec 017 (US2): al cambiar el rol de una cuenta (quitar el rol Docente, aceptar una invitación) se cierran sus
-- sesiones, porque el token de acceso lleva el rol.
ALTER TYPE "auth"."SessionEndReason" ADD VALUE IF NOT EXISTS 'role_changed';
