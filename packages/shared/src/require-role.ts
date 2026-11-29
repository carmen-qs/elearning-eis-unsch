import type { RequestHandler } from 'express';
import { AppError } from './app-error.js';
import type { AuthContext, AuthRole } from './auth-guard.js';

/**
 * Corta temprano según el rol del token (úsese después de `createAuthGuard`). El rol del token
 * puede tener hasta 15 min de antigüedad; los casos de uso que lo necesiten deben comprobar además
 * la propiedad del recurso en su propia base de datos.
 */
export const requireRole =
  (...roles: AuthRole[]): RequestHandler =>
  (_req, res, next) => {
    const auth = res.locals['auth'] as AuthContext | undefined;
    if (!auth) return next(new AppError('Debes iniciar sesión', 401, 'UNAUTHORIZED'));
    if (!roles.includes(auth.role)) {
      return next(new AppError('No tienes permiso para realizar esta acción', 403, 'FORBIDDEN'));
    }
    next();
  };
