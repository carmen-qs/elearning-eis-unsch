import express, { type Express } from 'express';
import { AppError, createErrorMiddleware, createRequestId, notFoundHandler } from '@eis/shared';
import type { Container } from '../container.js';

export const SERVICE_NAME = 'notification-worker';

/** El worker no expone API de negocio: solo el estado para el orquestador (principio IX). */
export function createApp({ logger, health }: Pick<Container, 'logger' | 'health'>): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(createRequestId({ logger }));
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });

  app.get('/health', async (_req, res, next) => {
    try {
      await health();
      res.json({ status: 'ok', service: SERVICE_NAME });
    } catch (err) {
      logger.warn(
        { err: err instanceof Error ? err.message : String(err) },
        'health: dependencia caída',
      );
      res.setHeader('Retry-After', '5');
      next(
        new AppError(
          'Servicio no disponible temporalmente. Intenta de nuevo en unos segundos.',
          503,
          'SERVICE_UNAVAILABLE',
        ),
      );
    }
  });

  app.use(notFoundHandler);
  app.use(createErrorMiddleware(logger));
  return app;
}
