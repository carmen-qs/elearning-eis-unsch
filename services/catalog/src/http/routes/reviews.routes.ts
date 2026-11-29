import { Router } from 'express';
import type { RequestHandler } from 'express';
import { requireRole, requireVerifiedEmail, type AuthContext } from '@eis/shared';
import {
  createReview,
  getMyReview,
  updateMyReview,
  type ReviewDeps,
} from '../../application/use-cases/reviews/index.js';
import type { CacheHeaders } from '../middleware/cache-headers.js';
import { requireTokenName } from '../middleware/require-token-name.js';
import { validate, validated } from '../middleware/validate.js';
import { reviewBody, reviewSlugParams } from '../schemas/reviews.js';

const studentOf = (res: { locals: Record<string, unknown> }) => {
  const auth = res.locals['auth'] as AuthContext;
  return { id: auth.sub, name: auth.name ?? '' };
};
const requestIdOf = (res: { locals: Record<string, unknown> }) =>
  String(res.locals['requestId'] ?? '');

/**
 * US4: reseñas de estudiantes inscritos. La lista pública (`GET /courses/{slug}/reviews`) está en las
 * rutas públicas; aquí solo lo que exige sesión de estudiante. Nunca se cachea.
 */
export function reviewRoutes(
  deps: ReviewDeps,
  { guard, headers }: { guard: RequestHandler; headers: CacheHeaders },
): Router {
  const r = Router();
  // El guard va por ruta (no `r.use`): este router comparte el prefijo `/courses` con las rutas públicas.
  const student = [headers.noStore, guard, requireRole('student')];
  const write = [...student, requireVerifiedEmail, requireTokenName];

  r.post(
    '/courses/:slug/reviews',
    ...write,
    validate({ params: reviewSlugParams, body: reviewBody }),
    async (req, res) => {
      const { slug } = validated(res, 'params', reviewSlugParams);
      const review = await createReview(deps, {
        student: studentOf(res),
        requestId: requestIdOf(res),
        slug,
        rating: req.body.rating,
        comment: req.body.comment,
      });
      res.status(201).json(review);
    },
  );

  r.get(
    '/courses/:slug/reviews/me',
    ...student,
    validate({ params: reviewSlugParams }),
    async (_req, res) => {
      const { slug } = validated(res, 'params', reviewSlugParams);
      res.json(await getMyReview(deps, { studentId: studentOf(res).id, slug }));
    },
  );

  r.patch(
    '/courses/:slug/reviews/me',
    ...write,
    validate({ params: reviewSlugParams, body: reviewBody }),
    async (req, res) => {
      const { slug } = validated(res, 'params', reviewSlugParams);
      res.json(
        await updateMyReview(deps, {
          student: studentOf(res),
          requestId: requestIdOf(res),
          slug,
          rating: req.body.rating,
          comment: req.body.comment,
        }),
      );
    },
  );

  return r;
}
