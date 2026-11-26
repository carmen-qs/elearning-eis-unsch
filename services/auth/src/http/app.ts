import cookieParser from 'cookie-parser';
import express, { type Express } from 'express';
import { createErrorMiddleware, createRequestId, notFoundHandler } from '@eis/shared';
import type { Container } from '../container.js';
import { mapDomainErrors } from './middleware/domain-errors.js';
import { registerRoutes } from './routes/register.routes.js';
import { sessionRoutes } from './routes/session.routes.js';

export const SERVICE_NAME = 'auth';

export function createApp({
  logger,
  deps,
  auth,
  config,
}: Pick<Container, 'logger' | 'deps' | 'auth' | 'config'>): Express {
  const app = express();
  app.disable('x-powered-by');
  // El gateway (nginx) termina TLS y reenvía la IP real en X-Forwarded-For.
  app.set('trust proxy', true);
  app.use(createRequestId({ logger }));
  app.use(express.json({ limit: '10kb' }));
  app.use(cookieParser());

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: SERVICE_NAME });
  });

  // Rutas de cada historia (todas con validate(...) de Zod).
  app.use(registerRoutes(deps));
  app.use(sessionRoutes(deps, { guard: auth.guard, cookieSecure: config.cookieSecure }));

  app.use(notFoundHandler);
  app.use(mapDomainErrors);
  app.use(createErrorMiddleware(logger));
  return app;
}
