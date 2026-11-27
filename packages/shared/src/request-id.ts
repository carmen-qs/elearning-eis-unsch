import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import type { Logger } from 'pino';

const VALID_ID = /^[A-Za-z0-9._-]{1,64}$/;

export interface RequestIdOptions {
  logger: Logger;
}

/**
 * Asigna un id a cada petición (respeta X-Request-Id válido), lo devuelve en la cabecera,
 * deja `res.locals.requestId` y un logger hijo en `res.locals.log`, y registra una línea JSON
 * por petición completada (principio IX).
 */
export function createRequestId({ logger }: RequestIdOptions): RequestHandler {
  return (req, res, next) => {
    const incoming = req.headers['x-request-id'];
    const requestId =
      typeof incoming === 'string' && VALID_ID.test(incoming) ? incoming : randomUUID();
    const log = logger.child({ requestId });
    res.locals['requestId'] = requestId;
    res.locals['log'] = log;
    res.setHeader('X-Request-Id', requestId);
    const start = process.hrtime.bigint();
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
      log.info(
        {
          method: req.method,
          path: req.originalUrl.split('?')[0],
          status: res.statusCode,
          durationMs,
        },
        'petición completada',
      );
    });
    next();
  };
}
