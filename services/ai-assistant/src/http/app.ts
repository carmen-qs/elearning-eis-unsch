import express, { type Express } from 'express';
import { AppError, createErrorMiddleware, createRequestId, notFoundHandler } from '@eis/shared';
import type { Container } from '../container.js';
import { mapDomainErrors } from './middleware/domain-errors.js';
import { aiRoutes } from './routes/ai.routes.js';

export const SERVICE_NAME = 'ai-assistant';

export function createApp({
  logger,
  health,
  deps,
  auth,
}: Pick<Container, 'logger' | 'health' | 'deps' | 'auth'>): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(createRequestId({ logger }));
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });
  // El webhook necesita el cuerpo crudo para verificar la firma.
  app.use('/ai/webhooks/stream', express.raw({ type: '*/*', limit: '64kb' }));
  app.use(express.json({ limit: '4kb' }));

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

  app.use(aiRoutes(deps.routes, auth.guard));
  app.use(notFoundHandler);
  app.use(mapDomainErrors);
  app.use(createErrorMiddleware(logger));
  return app;
}
