import express, { type Express } from 'express';
import {
  AppError,
  createErrorMiddleware,
  createRequestId,
  notFoundHandler,
  requireRole,
} from '@eis/shared';
import { GatewayUnavailableError, WebhookAuthError } from '../application/ports/index.js';
import type { Container } from '../container.js';
import { mapDomainErrors } from './middleware/domain-errors.js';
import { webhookBasicAuth } from './middleware/webhook-basic-auth.js';
import { complaintRoutes } from './routes/complaints.routes.js';
import { couponRoutes } from './routes/coupons.routes.js';
import { enrollmentRoutes } from './routes/enrollments.routes.js';
import { purchaseRoutes } from './routes/purchase.routes.js';

export const SERVICE_NAME = 'purchase';

export function createApp({
  logger,
  health,
  deps,
  auth,
  config,
}: Pick<Container, 'logger' | 'health' | 'deps' | 'auth' | 'config'>): Express {
  const app = express();
  app.disable('x-powered-by');
  // Spec 018: la IP del cliente (límite del Libro de Reclamaciones) llega por el gateway.
  app.set('trust proxy', config.trustedProxyHops);
  app.use(createRequestId({ logger }));
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });

  // Webhook: cuerpo crudo (la firma se calcula sobre los bytes exactos) y sin JWT. El Basic Auth opcional de
  // Culqi (spec 013) va antes de leer el cuerpo: un aviso no autenticado no se lee ni se re-consulta.
  app.post(
    '/webhooks/payment',
    webhookBasicAuth(config.webhookBasicAuth, logger),
    express.raw({ type: '*/*', limit: '64kb' }),
    async (req, res, next) => {
      try {
        const headers: Record<string, string | undefined> = {};
        for (const [k, v] of Object.entries(req.headers)) headers[k] = Array.isArray(v) ? v[0] : v;
        const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        const outcome = await deps.resolve.handleWebhook(raw, headers);
        // Diagnóstico sin datos del cliente: solo el tipo y el id del aviso, y qué se hizo con él.
        let meta: { type?: unknown; id?: unknown; dataKeys?: string[] } = {};
        try {
          const b = JSON.parse(raw.toString('utf8')) as {
            type?: unknown;
            id?: unknown;
            data?: unknown;
          };
          let d: unknown = b.data;
          if (typeof d === 'string') d = JSON.parse(d);
          meta = {
            type: b.type,
            id: b.id,
            dataKeys: d && typeof d === 'object' ? Object.keys(d as object).slice(0, 12) : [],
          };
        } catch {
          /* cuerpo ilegible */
        }
        logger.info({ outcome, ...meta }, 'webhook: aviso recibido');
        res.json({ received: true });
      } catch (err) {
        if (err instanceof GatewayUnavailableError) {
          // No se pudo re-consultar: se responde 200 (no hace falta que la pasarela reintente) y el
          // reconciliador cerrará el pago.
          logger.warn({}, 'webhook: la pasarela no respondió al re-consultar');
          return res.json({ received: true });
        }
        if (err instanceof WebhookAuthError) {
          return next(new AppError('No se pudo autenticar el aviso', 401, 'UNAUTHORIZED'));
        }
        next(err);
      }
    },
  );

  app.use(express.json({ limit: '16kb' }));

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

  app.use(purchaseRoutes(deps.purchaseRoutes, auth.guard));
  app.use(enrollmentRoutes(deps.enrollmentRoutes, auth.guard));
  app.use(couponRoutes(deps.couponRoutes, auth.guard));
  app.use(complaintRoutes(deps.complaintRoutes, auth.guard));
  app.get(
    '/admin/metrics',
    (_req, res, next) => {
      res.setHeader('Cache-Control', 'private, no-store');
      next();
    },
    auth.guard,
    requireRole('director'),
    async (_req, res, next) => {
      try {
        res.json(await deps.metrics.execute());
      } catch (err) {
        next(err);
      }
    },
  );

  app.use(notFoundHandler);
  app.use(mapDomainErrors);
  app.use(createErrorMiddleware(logger));
  return app;
}
