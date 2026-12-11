import { Router } from 'express';
import type { RequestHandler } from 'express';
import { randomUUID } from 'node:crypto';
import { requireRole, requireVerifiedEmail, type AuthContext } from '@eis/shared';
import {
  approveSubmission,
  createCategory,
  getCourseAsDirector,
  getSubmissionDiff,
  setReviewVisibility,
  listSubmissions,
  rejectSubmission,
  transferCourse,
  listCoursesAsDirector,
  listAudit,
  changeCourseStatus,
  updateCategory,
  type DirectorDeps,
} from '../../application/use-cases/director/index.js';
import type { CacheHeaders } from '../middleware/cache-headers.js';
import { validate, validated } from '../middleware/validate.js';
import { courseIdParams } from '../schemas/teacher.js';
import { reviewIdParams, visibilityBody } from '../schemas/reviews.js';
import {
  categoryBody,
  categoryIdParams,
  inboxQuery,
  rejectBody,
  submissionIdParams,
  transferBody,
  directorCoursesQuery,
  auditQuery,
  approveBody,
  statusBody,
} from '../schemas/director.js';

const directorOf = (res: { locals: Record<string, unknown> }) =>
  (res.locals['auth'] as AuthContext).sub;
const requestIdOf = (res: { locals: Record<string, unknown> }) =>
  String(res.locals['requestId'] ?? randomUUID());

/**
 * US3: autorización por la Dirección y categorías. Solo el rol `director` (y con correo verificado
 * para escribir). Quien es autor de un curso no decide sobre él (lo comprueba el caso de uso).
 * Nunca se cachean.
 */
export function directorRoutes(
  deps: DirectorDeps,
  { guard, headers }: { guard: RequestHandler; headers: CacheHeaders },
): Router {
  const r = Router();
  const director = [headers.noStore, guard, requireRole('director')];
  const write = [...director, requireVerifiedEmail];

  r.get(
    '/director/submissions',
    ...director,
    validate({ query: inboxQuery }),
    async (_req, res) => {
      const q = validated(res, 'query', inboxQuery);
      res.json(
        await listSubmissions(deps, {
          status: q.status,
          ...(q.cursor ? { cursor: q.cursor } : {}),
          limit: q.limit,
        }),
      );
    },
  );

  // Spec 017 (US4): auditoría de cursos.
  r.get('/director/audit', ...director, validate({ query: auditQuery }), async (_req, res) => {
    const q = validated(res, 'query', auditQuery);
    res.json(
      await listAudit(deps, {
        limit: q.limit,
        ...(q.courseId ? { courseId: q.courseId } : {}),
        ...(q.actorId ? { actorId: q.actorId } : {}),
        ...(q.teacherId ? { teacherId: q.teacherId } : {}),
        ...(q.action ? { action: q.action } : {}),
        ...(q.cursor ? { cursor: q.cursor } : {}),
      }),
    );
  });

  // Spec 017: cualquier curso, para transferirlo o cambiar su estado.
  r.get(
    '/director/courses',
    ...director,
    validate({ query: directorCoursesQuery }),
    async (_req, res) => {
      const q = validated(res, 'query', directorCoursesQuery);
      res.json(
        await listCoursesAsDirector(deps, {
          ...(q.status ? { status: q.status } : {}),
          ...(q.q ? { q: q.q } : {}),
          ...(q.cursor ? { cursor: q.cursor } : {}),
          limit: q.limit,
        }),
      );
    },
  );

  r.get(
    '/director/courses/:courseId',
    ...director,
    validate({ params: courseIdParams }),
    async (_req, res) => {
      const { courseId } = validated(res, 'params', courseIdParams);
      res.json(await getCourseAsDirector(deps, { courseId }));
    },
  );

  // Spec 017 (US5): publicar, «Próximamente» o retirar del catálogo.
  r.post(
    '/director/courses/:courseId/status',
    ...write,
    validate({ params: courseIdParams, body: statusBody }),
    async (req, res) => {
      const { courseId } = validated(res, 'params', courseIdParams);
      const body = req.body as { action: 'publish' | 'coming_soon' | 'retire'; reason?: string };
      res.json(
        await changeCourseStatus(deps, {
          directorId: directorOf(res),
          courseId,
          action: body.action,
          ...(body.reason !== undefined ? { reason: body.reason } : {}),
          requestId: requestIdOf(res),
        }),
      );
    },
  );

  // Spec 017 (US3): transferir un curso a otro docente.
  r.post(
    '/director/courses/:courseId/transfer',
    ...write,
    validate({ params: courseIdParams, body: transferBody }),
    async (req, res) => {
      const { courseId } = validated(res, 'params', courseIdParams);
      const { teacherId } = req.body as { teacherId: string };
      res.json(
        await transferCourse(deps, {
          directorId: directorOf(res),
          courseId,
          teacherId,
          requestId: requestIdOf(res),
        }),
      );
    },
  );

  // Spec 017 (FR-036): qué cambia un envío de cambios respecto de lo publicado.
  r.get(
    '/director/submissions/:submissionId/diff',
    ...director,
    validate({ params: submissionIdParams }),
    async (_req, res) => {
      const { submissionId } = validated(res, 'params', submissionIdParams);
      res.json(await getSubmissionDiff(deps, { submissionId }));
    },
  );

  r.post(
    '/director/submissions/:submissionId/approve',
    ...write,
    validate({ params: submissionIdParams, body: approveBody }),
    async (req, res) => {
      const { submissionId } = validated(res, 'params', submissionIdParams);
      const as = (req.body as { as?: 'published' | 'coming_soon' } | undefined)?.as;
      res.json(
        await approveSubmission(deps, {
          directorId: directorOf(res),
          submissionId,
          requestId: requestIdOf(res),
          ...(as ? { as } : {}),
        }),
      );
    },
  );

  r.post(
    '/director/submissions/:submissionId/reject',
    ...write,
    validate({ params: submissionIdParams, body: rejectBody }),
    async (req, res) => {
      const { submissionId } = validated(res, 'params', submissionIdParams);
      res.json(
        await rejectSubmission(deps, {
          directorId: directorOf(res),
          submissionId,
          reason: req.body.reason,
          requestId: requestIdOf(res),
        }),
      );
    },
  );

  // Categorías: la lectura pública (GET /categories) está en las rutas públicas.
  r.post('/categories', ...write, validate({ body: categoryBody }), async (req, res) => {
    const category = await createCategory(deps, {
      directorId: directorOf(res),
      requestId: requestIdOf(res),
      name: req.body.name,
      ...(req.body.description !== undefined ? { description: req.body.description } : {}),
    });
    res.status(201).json(category);
  });

  r.put(
    '/categories/:categoryId',
    ...write,
    validate({ params: categoryIdParams, body: categoryBody }),
    async (req, res) => {
      const { categoryId } = validated(res, 'params', categoryIdParams);
      res.json(
        await updateCategory(deps, {
          directorId: directorOf(res),
          requestId: requestIdOf(res),
          categoryId,
          name: req.body.name,
          ...(req.body.description !== undefined ? { description: req.body.description } : {}),
        }),
      );
    },
  );

  // FR-032: oculta (con motivo) o vuelve a mostrar una reseña.
  r.put(
    '/reviews/:reviewId/visibility',
    ...write,
    validate({ params: reviewIdParams, body: visibilityBody }),
    async (req, res) => {
      const { reviewId } = validated(res, 'params', reviewIdParams);
      res.json(
        await setReviewVisibility(deps, {
          directorId: directorOf(res),
          requestId: requestIdOf(res),
          reviewId,
          hidden: req.body.hidden,
          reason: req.body.reason,
        }),
      );
    },
  );

  return r;
}
