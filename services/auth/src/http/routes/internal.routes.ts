import { timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { AppError } from '@eis/shared';
import type { Deps } from '../../application/use-cases/deps.js';
import { validate, validated } from '../middleware/validate.js';
import { userIdParams } from '../schemas/admin.js';

const tokenMatches = (given: string | undefined, expected: string) => {
  const a = Buffer.from(given ?? '');
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
};

/**
 * Servicio a servicio (certificados). Autenticado con `X-Internal-Token` (`INTERNAL_API_TOKEN`); sin
 * token configurado responde 404 y nginx no expone `/api/auth/internal/`. Solo devuelve el nombre
 * visible: nunca correo ni datos de sesión.
 */
export function internalRoutes(deps: Deps, internalToken: string | undefined): Router {
  const r = Router();
  r.get(
    '/internal/users/:userId/profile',
    // Los parámetros se validan primero: un id mal formado es un error de entrada, no de credencial.
    validate({ params: userIdParams }),
    (req, _res, next) => {
      if (!internalToken) return next(new AppError('Recurso no encontrado', 404, 'NOT_FOUND'));
      if (!tokenMatches(req.header('x-internal-token'), internalToken)) {
        return next(new AppError('Credencial de servicio inválida', 401, 'UNAUTHORIZED'));
      }
      next();
    },
    async (_req, res) => {
      const { userId } = validated(res, 'params', userIdParams);
      const user = await deps.users.findById(userId);
      if (!user) throw new AppError('La cuenta no existe', 404, 'NOT_FOUND');
      res.setHeader('Cache-Control', 'private, no-store');
      res.json({ id: user.id, name: user.name });
    },
  );
  return r;
}
