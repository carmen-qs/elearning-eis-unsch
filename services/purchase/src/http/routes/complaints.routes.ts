import { isIP } from 'node:net';
import { Router, type RequestHandler } from 'express';
import { requireRole } from '@eis/shared';
import type { z } from 'zod';
import type {
  FileComplaintUseCase,
  ListComplaintsUseCase,
} from '../../application/use-cases/complaints.js';
import { validate, validated } from '../middleware/validate.js';
import { complaintBody, complaintsQuery } from '../schemas/index.js';

export interface ComplaintRouteDeps {
  file: FileComplaintUseCase;
  list: ListComplaintsUseCase;
}

const noStore: RequestHandler = (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
};

/**
 * Spec 018: `POST /complaints` es pública (el Libro de Reclamaciones no exige cuenta) y limitada por IP;
 * `GET /director/complaints` es el registro para la Dirección.
 */
export function complaintRoutes(deps: ComplaintRouteDeps, guard: RequestHandler): Router {
  const r = Router();

  r.post('/complaints', noStore, validate({ body: complaintBody }), async (req, res, next) => {
    try {
      const ip = req.ip && isIP(req.ip) ? req.ip : '0.0.0.0';
      const out = await deps.file.execute({
        input: req.body as z.infer<typeof complaintBody>,
        ip,
        userId: null,
        requestId: String(res.locals['requestId'] ?? ''),
      });
      res.status(201).json(out);
    } catch (err) {
      next(err);
    }
  });

  r.get(
    '/director/complaints',
    noStore,
    guard,
    requireRole('director'),
    validate({ query: complaintsQuery }),
    async (_req, res, next) => {
      try {
        const q = validated(res, 'query', complaintsQuery);
        res.json(await deps.list.execute(q.cursor ?? null, q.limit));
      } catch (err) {
        next(err);
      }
    },
  );
  return r;
}
