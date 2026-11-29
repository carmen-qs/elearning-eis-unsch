import { Router, type RequestHandler } from 'express';
import { requireRole, requireVerifiedEmail, type AuthContext } from '@eis/shared';
import type { EnrollFreeUseCase } from '../../application/use-cases/enroll-free.js';
import type {
  GetMyAccessUseCase,
  ListMyEnrollmentsUseCase,
} from '../../application/use-cases/queries.js';
import { validate, validated } from '../middleware/validate.js';
import { courseIdParams as courseParams, enrollFreeBody } from '../schemas/index.js';
import type { z } from 'zod';

export interface EnrollmentRouteDeps {
  enrollFree: EnrollFreeUseCase;
  list: ListMyEnrollmentsUseCase;
  access: GetMyAccessUseCase;
}

const userOf = (res: { locals: Record<string, unknown> }) =>
  (res.locals['auth'] as AuthContext).sub;
const noStore: RequestHandler = (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
};

export function enrollmentRoutes(deps: EnrollmentRouteDeps, guard: RequestHandler): Router {
  const r = Router();
  const student = [noStore, guard, requireRole('student')];

  r.post(
    '/enrollments/free',
    ...student,
    requireVerifiedEmail,
    validate({ body: enrollFreeBody }),
    async (req, res, next) => {
      try {
        const body = req.body as z.infer<typeof enrollFreeBody>;
        const out = await deps.enrollFree.execute({
          userId: userOf(res),
          courseSlug: body.courseSlug,
          requestId: String(res.locals['requestId'] ?? ''),
        });
        res.status(out.created ? 201 : 200).json(out.enrollment);
      } catch (err) {
        next(err);
      }
    },
  );

  r.get('/enrollments/me', ...student, async (_req, res, next) => {
    try {
      res.json(await deps.list.execute(userOf(res)));
    } catch (err) {
      next(err);
    }
  });

  r.get(
    '/enrollments/me/:courseId/access',
    ...student,
    validate({ params: courseParams }),
    async (_req, res, next) => {
      try {
        const { courseId } = validated(res, 'params', courseParams);
        res.json(await deps.access.execute(userOf(res), courseId));
      } catch (err) {
        next(err);
      }
    },
  );

  return r;
}
