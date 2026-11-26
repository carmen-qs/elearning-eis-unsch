import cookieParser from 'cookie-parser';
import express, { type Express } from 'express';
import { createErrorMiddleware, createRequestId, notFoundHandler, type Logger } from '@eis/shared';
import { mapDomainErrors } from './middleware/domain-errors.js';

export const SERVICE_NAME = 'auth';

export interface AppDeps {
  logger: Logger;
}

export function createApp({ logger }: AppDeps): Express {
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

  // Las rutas de cada historia se montan aquí (todas con validate(...) de Zod).

  app.use(notFoundHandler);
  app.use(mapDomainErrors);
  app.use(createErrorMiddleware(logger));
  return app;
}
