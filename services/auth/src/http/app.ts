import cookieParser from 'cookie-parser';
import express, { type Express } from 'express';
import { createErrorMiddleware, createRequestId, notFoundHandler } from '@eis/shared';
import type { Container } from '../container.js';
import { mapDomainErrors } from './middleware/domain-errors.js';
import { adminRoutes } from './routes/admin.routes.js';
import { internalRoutes } from './routes/internal.routes.js';
import { passwordRoutes } from './routes/password.routes.js';
import { registerRoutes } from './routes/register.routes.js';
import { sessionRoutes } from './routes/session.routes.js';
import { directorTeacherRoutes } from './routes/director-teachers.routes.js';
import { teacherApplicationRoutes } from './routes/teacher-applications.routes.js';
import { teacherInvitationRoutes } from './routes/teacher-invitations.routes.js';

export const SERVICE_NAME = 'auth';

export function createApp({
  logger,
  deps,
  auth,
  config,
}: Pick<Container, 'logger' | 'deps' | 'auth' | 'config'>): Express {
  const app = express();
  app.disable('x-powered-by');
  // Solo se confía en los saltos de proxy conocidos (nginx sobrescribe X-Forwarded-For con la IP
  // real). `true` permitiría que el cliente falsifique su IP. Ver infra/README.md.
  app.set('trust proxy', config.trustedProxyHops);
  app.use(createRequestId({ logger }));
  // Hallazgo 10: nunca interpretar una respuesta como otro tipo; y las que llevan tokens no se
  // guardan en cachés compartidas ni del navegador.
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });
  app.use(['/login', '/refresh', '/me'], (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    next();
  });
  app.use(express.json({ limit: '10kb' }));
  app.use(cookieParser());

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: SERVICE_NAME });
  });

  // Rutas de cada historia (todas con validate(...) de Zod).
  app.use(registerRoutes(deps));
  app.use(passwordRoutes(deps));
  app.use(internalRoutes(deps, config.internalApiToken));
  app.use(adminRoutes(deps, { guard: auth.guard }));
  // Spec 017: incorporación de docentes
  app.use(directorTeacherRoutes(deps, { guard: auth.guard }));
  app.use(teacherApplicationRoutes(deps, { guard: auth.guard }));
  app.use(teacherInvitationRoutes(deps, { guard: auth.guard, cookieSecure: config.cookieSecure }));
  app.use(sessionRoutes(deps, { guard: auth.guard, cookieSecure: config.cookieSecure }));

  app.use(notFoundHandler);
  app.use(mapDomainErrors);
  app.use(createErrorMiddleware(logger));
  return app;
}
