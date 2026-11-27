import { Router } from 'express';
import type { PublicDeps } from '../../application/use-cases/public/index.js';
import {
  getCourse,
  listCategories,
  listCourses,
  listReviews,
} from '../../application/use-cases/public/index.js';
import { DomainError } from '../../domain/errors.js';
import type { CacheHeaders } from '../middleware/cache-headers.js';
import { validate, validated } from '../middleware/validate.js';
import { catalogQuery, pageQuery, slugParams } from '../schemas/public.js';

const NOT_FOUND = 'El curso no existe o no está disponible';

/**
 * US1: consulta pública (sin sesión). No usa `auth-guard`. Todas las respuestas 200 son cacheables
 * por el borde; los errores no. Un curso que no está publicado responde igual que uno inexistente.
 */
export function publicRoutes(deps: PublicDeps, headers: CacheHeaders): Router {
  const r = Router();
  r.use(headers.publicDefault);

  r.get('/categories', async (_req, res) => {
    const { data, hit } = await listCategories(deps);
    headers.publicOk(res, { hit, tags: ['catalog-list'] });
    res.json({ items: data });
  });

  r.get('/courses', validate({ query: catalogQuery }), async (_req, res) => {
    const query = validated(res, 'query', catalogQuery);
    const { data, hit } = await listCourses(deps, query);
    headers.publicOk(res, { hit, tags: ['catalog-list'] });
    res.json(data);
  });

  r.get('/courses/:slug', validate({ params: slugParams }), async (_req, res) => {
    const { slug } = validated(res, 'params', slugParams);
    const { data, hit } = await getCourse(deps, slug);
    if (!data) {
      headers.publicMissing(res, { hit });
      throw new DomainError('NOT_FOUND', NOT_FOUND);
    }
    headers.publicOk(res, { hit, tags: [`course-${slug}`] });
    res.json(data);
  });

  r.get(
    '/courses/:slug/reviews',
    validate({ params: slugParams, query: pageQuery }),
    async (_req, res) => {
      const { slug } = validated(res, 'params', slugParams);
      const { page, pageSize } = validated(res, 'query', pageQuery);
      const { data, hit } = await listReviews(deps, slug, page, pageSize);
      if (!data) {
        headers.publicMissing(res, { hit });
        throw new DomainError('NOT_FOUND', NOT_FOUND);
      }
      headers.publicOk(res, { hit, tags: [`course-${slug}`] });
      res.json(data);
    },
  );

  return r;
}
