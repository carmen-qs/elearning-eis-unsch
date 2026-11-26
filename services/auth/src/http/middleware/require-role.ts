import type { RequestHandler } from 'express';
import { AppError, type AuthContext } from '@eis/shared';
import type { Role } from '../../domain/role.js';

/**
 * Corta temprano según el rol del token (después de `auth-guard`). El caso de uso vuelve a
 * comprobarlo contra la base de datos, porque el token puede tener hasta 15 min de antigüedad.
 */
export const requireRole =
  (...roles: Role[]): RequestHandler =>
  (_req, res, next) => {
    const auth = res.locals['auth'] as AuthContext | undefined;
    if (!auth) return next(new AppError('Debes iniciar sesión', 401, 'UNAUTHORIZED'));
    if (!(roles as string[]).includes(auth.role)) {
      return next(new AppError('No tienes permiso para realizar esta acción', 403, 'FORBIDDEN'));
    }
    next();
  };
