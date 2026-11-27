import type { RequestHandler } from 'express';
import { AppError, type AuthContext } from '@eis/shared';

/**
 * Las escrituras copian el nombre de la cuenta (`teacher_name`, `author_name`) desde el claim `name`
 * del JWT. Un token emitido antes de que `auth` lo incluyera no lo trae: se pide renovar la sesión
 * (`POST /refresh` en `auth`), no iniciar sesión de nuevo. Úsese después de `createAuthGuard`.
 */
export const requireTokenName: RequestHandler = (_req, res, next) => {
  const auth = res.locals['auth'] as AuthContext | undefined;
  if (!auth) return next(new AppError('Debes iniciar sesión', 401, 'UNAUTHORIZED'));
  if (!auth.name || auth.name.trim() === '') {
    return next(
      new AppError(
        'Tu sesión necesita renovarse para esta acción. Renueva el acceso e inténtalo de nuevo.',
        401,
        'TOKEN_OUTDATED',
      ),
    );
  }
  next();
};
