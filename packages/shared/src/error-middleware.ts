import type { ErrorRequestHandler, RequestHandler } from 'express';
import type { Logger } from 'pino';
import { AppError } from './app-error.js';

export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(new AppError(`Ruta no encontrada: ${req.method} ${req.path}`, 404, 'NOT_FOUND'));
};

interface ClientError {
  status: number;
  code: string;
  message: string;
}

/** Errores 4xx de librerías de Express (body-parser usa http-errors con `status` y `type`). */
function clientErrorOf(err: unknown): ClientError | null {
  const e = err as { status?: unknown; statusCode?: unknown; type?: unknown } | null;
  const status = typeof e?.status === 'number' ? e.status : e?.statusCode;
  if (typeof status !== 'number' || status < 400 || status >= 500) return null;
  switch (e?.type) {
    case 'entity.parse.failed':
      return {
        status: 400,
        code: 'INVALID_JSON',
        message: 'El cuerpo de la petición no es un JSON válido',
      };
    case 'entity.too.large':
      return {
        status: 413,
        code: 'PAYLOAD_TOO_LARGE',
        message: 'El cuerpo de la petición es demasiado grande',
      };
    default:
      return { status, code: 'BAD_REQUEST', message: 'La petición no es válida' };
  }
}

type Log = Pick<Logger, 'error'>;

/**
 * Middleware de errores. Usa el logger hijo de la petición (`res.locals.log`, con `requestId`)
 * para que los logs de error lleven el id de petición (principio IX).
 */
export function createErrorMiddleware(logger: Logger): ErrorRequestHandler {
  // Express identifica el manejador de errores por sus 4 parámetros.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  return (err, _req, res, _next) => {
    const log: Log = (res.locals['log'] as Log | undefined) ?? logger;
    const requestId = res.locals['requestId'] as string | undefined;
    const withId = (obj: Record<string, unknown>) =>
      res.locals['log'] ? obj : { ...obj, requestId };

    if (err instanceof AppError) {
      if (err.statusCode >= 500) log.error(withId({ err }), err.message);
      res
        .status(err.statusCode)
        .json({ error: { code: err.code, message: err.message, details: err.details } });
      return;
    }
    const client = clientErrorOf(err);
    if (client) {
      res.status(client.status).json({ error: { code: client.code, message: client.message } });
      return;
    }
    log.error(withId({ err }), 'error no controlado');
    res
      .status(500)
      .json({ error: { code: 'INTERNAL_ERROR', message: 'Error interno del servidor' } });
  };
}
