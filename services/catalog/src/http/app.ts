import express, { type Express } from 'express';
import { AppError, createErrorMiddleware, createRequestId, notFoundHandler } from '@eis/shared';
import type { Container } from '../container.js';
import { createCacheHeaders } from './middleware/cache-headers.js';
import { mapDomainErrors } from './middleware/domain-errors.js';
import { reviewRoutes } from './routes/reviews.routes.js';
import { directorRoutes } from './routes/director.routes.js';
import { lessonVideoRoutes } from './routes/lessons.routes.js';
import { videoUploadRoutes } from './routes/video-upload.routes.js';
import { teacherRoutes } from './routes/teacher.routes.js';
import { publicRoutes } from './routes/public.routes.js';

export const SERVICE_NAME = 'catalog';

export function createApp({
  logger,
  health,
  publicDeps,
  teacherDeps,
  directorDeps,
  reviewDeps,
  lessonVideos,
  videoDeps,
  auth,
  config,
}: Pick<
  Container,
  | 'logger'
  | 'health'
  | 'publicDeps'
  | 'teacherDeps'
  | 'directorDeps'
  | 'reviewDeps'
  | 'lessonVideos'
  | 'videoDeps'
  | 'auth'
  | 'config'
>): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(createRequestId({ logger }));
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });
  app.use(express.json({ limit: '256kb' }));

  // Principio IX: el orquestador (y las pruebas) verifican PostgreSQL y Redis, no solo el proceso.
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

  const cacheHeaders = createCacheHeaders({ edge: config.edge, mode: config.cdn.mode });

  // Las rutas de cada historia se montan aquí (públicas sin guard; el resto con `auth.guard`).
  app.use(publicRoutes(publicDeps, cacheHeaders));
  // Antes que `teacherRoutes` (que exige rol docente en todo `/teacher`): la Dirección también sube videos.
  app.use(
    videoUploadRoutes(videoDeps, {
      guard: auth.guard,
      headers: cacheHeaders,
      enabled: config.video.storage === 's3',
    }),
  );
  app.use(teacherRoutes(teacherDeps, { guard: auth.guard, headers: cacheHeaders }));
  app.use(reviewRoutes(reviewDeps, { guard: auth.guard, headers: cacheHeaders }));
  app.use(
    lessonVideoRoutes(lessonVideos, {
      guard: auth.guard,
      headers: cacheHeaders,
      internalToken: config.internalApiToken,
      uploadsOnly: config.video.storage === 's3',
    }),
  );
  app.use(directorRoutes(directorDeps, { guard: auth.guard, headers: cacheHeaders }));

  app.use(notFoundHandler);
  app.use(mapDomainErrors);
  app.use(createErrorMiddleware(logger));
  return app;
}
