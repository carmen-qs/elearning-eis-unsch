import { timingSafeEqual } from 'node:crypto';
import { Router, type RequestHandler } from 'express';
import { AppError, requireRole, requireVerifiedEmail, type AuthContext } from '@eis/shared';
import { z } from 'zod';
import type { PrismaLessonVideoStore } from '../../infrastructure/prisma/lesson-video-store.js';
import type { CacheHeaders } from '../middleware/cache-headers.js';
import { validate, validated } from '../middleware/validate.js';

const videoParams = z.object({ courseId: z.uuid(), lessonId: z.uuid() });
const videoBody = z
  .object({
    streamVideoUid: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9]{8,64}$/)
      .nullable(),
  })
  .strict();
const outlineParams = z.object({ courseId: z.uuid() });
/**
 * Spec 015: `include=unpublished` también devuelve borradores y cursos en revisión (con su `status`).
 * Spec 017: `include=draft` devuelve la versión en borrador de un curso vivo (para su docente y la Dirección).
 */
const outlineQuery = z.object({ include: z.enum(['unpublished', 'draft']).optional() });
const byVideoParams = z.object({ uid: z.string().regex(/^[A-Za-z0-9]{8,64}$/) });
const teacherParams = z.object({ teacherId: z.uuid() });
const STATUSES = ['draft', 'in_review', 'published', 'rejected', 'coming_soon'] as const;
const teacherCoursesQuery = z.object({
  status: z
    .string()
    .transform((v) => v.split(',').filter(Boolean))
    .pipe(z.array(z.enum(STATUSES)).min(1))
    .optional(),
});

const tokenMatches = (given: string | undefined, expected: string) => {
  const a = Buffer.from(given ?? '');
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
};

/**
 * - `PUT /teacher/courses/{courseId}/lessons/{lessonId}/video`: el docente dueño asigna el video de
 *   Cloudflare Stream de una clase (el UID nunca sale en la API pública).
 * - `GET /internal/courses/{courseId}/outline`: temario con duraciones y UIDs para el servicio de
 *   progreso. Servicio a servicio con `X-Internal-Token`; sin `INTERNAL_API_TOKEN` responde 404 y el
 *   gateway no lo expone (nginx bloquea `/api/catalog/internal/`).
 */
export function lessonVideoRoutes(
  store: PrismaLessonVideoStore,
  opts: {
    guard: RequestHandler;
    headers: CacheHeaders;
    internalToken: string | undefined;
    /** Spec 015: con almacenamiento propio el video se sube; asignar un UID responde 409. */
    uploadsOnly?: boolean;
  },
): Router {
  const r = Router();

  r.put(
    '/teacher/courses/:courseId/lessons/:lessonId/video',
    opts.headers.noStore,
    opts.guard,
    requireRole('teacher'),
    requireVerifiedEmail,
    (_req, _res, next) =>
      opts.uploadsOnly
        ? next(
            new AppError(
              'Sube el archivo del video desde el panel: esta plataforma guarda los videos en su almacenamiento',
              409,
              'VIDEO_UPLOAD_REQUIRED',
            ),
          )
        : next(),
    validate({ params: videoParams, body: videoBody }),
    async (req, res) => {
      const { courseId, lessonId } = validated(res, 'params', videoParams);
      const auth = res.locals['auth'] as AuthContext;
      const ok = await store.setVideo(auth.sub, courseId, lessonId, req.body.streamVideoUid);
      if (!ok) throw new AppError('La clase no existe', 404, 'NOT_FOUND');
      res.status(204).end();
    },
  );

  const internalAuth: RequestHandler = (req, _res, next) => {
    const expected = opts.internalToken;
    if (!expected) return next(new AppError('Recurso no encontrado', 404, 'NOT_FOUND'));
    if (!tokenMatches(req.header('x-internal-token'), expected)) {
      return next(new AppError('Credencial de servicio inválida', 401, 'UNAUTHORIZED'));
    }
    next();
  };

  r.get(
    '/internal/lessons/by-video/:uid',
    opts.headers.noStore,
    validate({ params: byVideoParams }),
    internalAuth,
    async (_req, res) => {
      const { uid } = validated(res, 'params', byVideoParams);
      const found = await store.lessonByVideo(uid);
      if (!found)
        throw new AppError('El video no está asignado a una clase publicada', 404, 'NOT_FOUND');
      res.json(found);
    },
  );

  // Spec 017 (R-05): cursos de un docente para que auth decida si puede quitarle el rol.
  r.get(
    '/internal/teachers/:teacherId/courses',
    opts.headers.noStore,
    validate({ params: teacherParams, query: teacherCoursesQuery }),
    internalAuth,
    async (_req, res) => {
      const { teacherId } = validated(res, 'params', teacherParams);
      const { status } = validated(res, 'query', teacherCoursesQuery);
      res.json({ items: await store.coursesOfTeacher(teacherId, status) });
    },
  );

  r.get(
    '/internal/courses/:courseId/outline',
    opts.headers.noStore,
    internalAuth,
    validate({ params: outlineParams, query: outlineQuery }),
    async (_req, res) => {
      const { courseId } = validated(res, 'params', outlineParams);
      const { include } = validated(res, 'query', outlineQuery);
      const outline =
        include === 'draft'
          ? await store.draftOutline(courseId)
          : await store.outline(courseId, {
              includeUnpublished: include === 'unpublished',
            });
      if (!outline) throw new AppError('El curso no está disponible', 404, 'NOT_FOUND');
      res.json(outline);
    },
  );

  return r;
}
