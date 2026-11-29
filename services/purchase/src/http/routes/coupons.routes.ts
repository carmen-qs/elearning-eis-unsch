import { Router, type RequestHandler } from 'express';
import { requireRole, type AuthContext } from '@eis/shared';
import type {
  CreateCouponUseCase,
  DeactivateCouponUseCase,
  ListCouponsUseCase,
} from '../../application/use-cases/coupons.js';
import { validate, validated } from '../middleware/validate.js';
import { createCouponBody, idParams, pageQuery } from '../schemas/index.js';
import type { z } from 'zod';

export interface CouponRouteDeps {
  create: CreateCouponUseCase;
  list: ListCouponsUseCase;
  deactivate: DeactivateCouponUseCase;
}

const noStore: RequestHandler = (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
};
const listQuery = pageQuery(100, 50);
const actorOf = (res: { locals: Record<string, unknown> }) =>
  (res.locals['auth'] as AuthContext).sub;

export function couponRoutes(deps: CouponRouteDeps, guard: RequestHandler): Router {
  const r = Router();
  const director = [noStore, guard, requireRole('director')];

  r.post('/coupons', ...director, validate({ body: createCouponBody }), async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof createCouponBody>;
      res.status(201).json(await deps.create.execute({ actorId: actorOf(res), ...body }));
    } catch (err) {
      next(err);
    }
  });

  r.get('/coupons', ...director, validate({ query: listQuery }), async (_req, res, next) => {
    try {
      const q = validated(res, 'query', listQuery);
      res.json(await deps.list.execute(q.page, q.pageSize));
    } catch (err) {
      next(err);
    }
  });

  r.post(
    '/coupons/:id/deactivate',
    ...director,
    validate({ params: idParams }),
    async (_req, res, next) => {
      try {
        const { id } = validated(res, 'params', idParams);
        res.json(await deps.deactivate.execute({ actorId: actorOf(res), couponId: id }));
      } catch (err) {
        next(err);
      }
    },
  );

  return r;
}
