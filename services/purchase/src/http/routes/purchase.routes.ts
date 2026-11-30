import { Router, type RequestHandler } from 'express';
import { AppError, requireRole, requireVerifiedEmail, type AuthContext } from '@eis/shared';
import type { PurchaseCourseUseCase } from '../../application/use-cases/purchase-course.js';
import type { ConfirmThreeDsUseCase } from '../../application/use-cases/confirm-3ds.js';
import type { QuoteUseCase } from '../../application/use-cases/coupons.js';
import type {
  GetMyPurchaseUseCase,
  ListMyPurchasesUseCase,
} from '../../application/use-cases/queries.js';
import { validate, validated } from '../middleware/validate.js';
import {
  confirm3dsBody,
  createPurchaseBody,
  idempotencyHeader,
  idParams,
  pageQuery,
  quoteBody,
} from '../schemas/index.js';
import { z } from 'zod';

export interface PurchaseRouteDeps {
  purchase: PurchaseCourseUseCase;
  quote: QuoteUseCase;
  list: ListMyPurchasesUseCase;
  get: GetMyPurchaseUseCase;
  confirm3ds: ConfirmThreeDsUseCase;
  /** Datos públicos de la pasarela para el navegador (la llave pública no es secreta). */
  publicConfig: () => { gateway: 'culqi' | 'fake'; publicKey: string | null };
}

const userOf = (res: { locals: Record<string, unknown> }) =>
  (res.locals['auth'] as AuthContext).sub;
const nameOf = (res: { locals: Record<string, unknown> }) =>
  (res.locals['auth'] as AuthContext).name;
const requestIdOf = (res: { locals: Record<string, unknown> }) =>
  String(res.locals['requestId'] ?? '');

const noStore: RequestHandler = (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
};

const historyQuery = pageQuery(50, 20);

export function purchaseRoutes(deps: PurchaseRouteDeps, guard: RequestHandler): Router {
  const r = Router();
  const student = [noStore, guard, requireRole('student')];

  r.post(
    '/purchases',
    ...student,
    requireVerifiedEmail,
    validate({ body: createPurchaseBody }),
    async (req, res, next) => {
      try {
        const headers = idempotencyHeader.safeParse({
          'idempotency-key': req.headers['idempotency-key'],
        });
        if (!headers.success) {
          throw new AppError(
            'Falta una Idempotency-Key válida (8 a 100 caracteres)',
            400,
            'VALIDATION_ERROR',
            [{ campo: 'headers.idempotency-key', motivo: 'obligatoria' }],
          );
        }
        const body = req.body as z.infer<typeof createPurchaseBody>;
        const out = await deps.purchase.execute({
          userId: userOf(res),
          courseSlug: body.courseSlug,
          paymentToken: body.paymentToken,
          email: body.email,
          couponCode: body.couponCode,
          deviceId: body.deviceId,
          payerName: nameOf(res),
          idempotencyKey: headers.data['idempotency-key'],
          requestId: requestIdOf(res),
        });
        if (out.replayed) res.setHeader('Idempotent-Replayed', 'true');
        // Una repetición de una compra confirmada responde 200 (resultado original); la primera, 201.
        const status = out.replayed && out.status === 201 ? 200 : out.status;
        res.status(status).json(out.body);
      } catch (err) {
        next(err);
      }
    },
  );

  // Antes de `/purchases/:id` para que "config" no se tome por un id.
  r.get('/purchases/config', ...student, (_req, res) => {
    res.json(deps.publicConfig());
  });

  r.post('/purchases/quote', ...student, validate({ body: quoteBody }), async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof quoteBody>;
      res.json(await deps.quote.execute({ userId: userOf(res), ...body }));
    } catch (err) {
      next(err);
    }
  });

  r.post(
    '/purchases/:id/3ds',
    ...student,
    requireVerifiedEmail,
    validate({ params: idParams, body: confirm3dsBody }),
    async (req, res, next) => {
      try {
        const { id } = validated(res, 'params', idParams);
        const body = req.body as z.infer<typeof confirm3dsBody>;
        const out = await deps.confirm3ds.execute({
          userId: userOf(res),
          paymentId: id,
          paymentToken: body.paymentToken,
          email: body.email,
          parameters3DS: body.parameters3DS,
          deviceId: body.deviceId,
          payerName: nameOf(res),
          requestId: requestIdOf(res),
        });
        res.status(out.status).json(out.body);
      } catch (err) {
        next(err);
      }
    },
  );

  r.get(
    '/purchases/me',
    noStore,
    guard,
    requireRole('student'),
    validate({ query: historyQuery }),
    async (_req, res, next) => {
      try {
        const q = validated(res, 'query', historyQuery);
        res.json(await deps.list.execute(userOf(res), q.page, q.pageSize));
      } catch (err) {
        next(err);
      }
    },
  );

  r.get(
    '/purchases/:id',
    noStore,
    guard,
    requireRole('student'),
    validate({ params: idParams }),
    async (_req, res, next) => {
      try {
        const { id } = validated(res, 'params', idParams);
        res.json(await deps.get.execute(userOf(res), id));
      } catch (err) {
        next(err);
      }
    },
  );

  return r;
}
