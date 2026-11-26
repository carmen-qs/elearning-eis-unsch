import type { ErrorRequestHandler, RequestHandler } from 'express';
import type { Logger } from 'pino';
import { AppError } from './app-error.js';

export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(new AppError(`Ruta no encontrada: ${req.method} ${req.path}`, 404, 'NOT_FOUND'));
};

export function createErrorMiddleware(logger: Logger): ErrorRequestHandler {
  // Express identifica el manejador de errores por sus 4 parámetros.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  return (err, _req, res, _next) => {
    if (err instanceof AppError) {
      if (err.statusCode >= 500) logger.error({ err }, err.message);
      res
        .status(err.statusCode)
        .json({ error: { code: err.code, message: err.message, details: err.details } });
      return;
    }
    logger.error({ err }, 'error no controlado');
    res
      .status(500)
      .json({ error: { code: 'INTERNAL_ERROR', message: 'Error interno del servidor' } });
  };
}
