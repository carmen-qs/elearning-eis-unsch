import express, { type Express } from 'express';
import { createErrorMiddleware, createLogger, notFoundHandler } from '@eis/shared';

export const SERVICE_NAME = 'notification-worker';

export function createApp(): Express {
  const logger = createLogger(SERVICE_NAME);
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json());

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: SERVICE_NAME });
  });

  app.use(notFoundHandler);
  app.use(createErrorMiddleware(logger));
  return app;
}
