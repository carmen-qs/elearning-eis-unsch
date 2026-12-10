import { Router, type RequestHandler } from 'express';
import { AppError, requireRole, requireVerifiedEmail, type AuthContext } from '@eis/shared';
import { z } from 'zod';
import {
  cancelVideoUpload,
  completeVideoUpload,
  createVideoUpload,
  getVideoUpload,
  listCourseVideos,
  presignUploadParts,
  removeLessonVideo,
  type VideoActor,
  type VideoDeps,
} from '../../application/use-cases/video/upload.js';
import type { CacheHeaders } from '../middleware/cache-headers.js';
import { validate, validated } from '../middleware/validate.js';

const lessonParams = z.object({ courseId: z.uuid(), lessonId: z.uuid() });
const uploadParams = lessonParams.extend({ uploadId: z.string().regex(/^[a-f0-9]{32}$/) });
const courseParams = z.object({ courseId: z.uuid() });
const createBody = z
  .object({
    fileName: z.string().trim().min(1).max(200),
    // Tipo y límites se validan en el dominio para responder 422 con el mensaje del contrato.
    contentType: z.string().max(100),
    sizeBytes: z.number().int().positive(),
    durationSeconds: z.number().positive(),
  })
  .strict();
const partsBody = z
  .object({
    partNumbers: z
      .array(z.number().int().min(1).max(10_000))
      .min(1)
      .max(20)
      .refine((a) => new Set(a).size === a.length, 'Hay partes repetidas'),
  })
  .strict();
const completeBody = z
  .object({
    parts: z
      .array(
        z
          .object({
            partNumber: z.number().int().min(1).max(10_000),
            etag: z.string().min(1).max(128),
          })
          .strict(),
      )
      .max(10_000),
  })
  .strict();

const actorOf = (res: { locals: Record<string, unknown> }): VideoActor => {
  const auth = res.locals['auth'] as AuthContext;
  return { id: auth.sub, role: auth.role };
};
const requestIdOf = (res: { locals: Record<string, unknown> }) =>
  String(res.locals['requestId'] ?? '');

/**
 * Spec 015, US1 (contracts/catalog-video-upload.md): subida directa al almacenamiento. Dueña del curso o
 * Dirección, correo verificado, sin caché. Con la opción Stream (`VIDEO_STORAGE=stream`) no hay subidas.
 */
export function videoUploadRoutes(
  deps: VideoDeps,
  opts: { guard: RequestHandler; headers: CacheHeaders; enabled: boolean },
): Router {
  const r = Router();
  const base = '/teacher/courses/:courseId/lessons/:lessonId/video';
  const common = [
    opts.headers.noStore,
    opts.guard,
    requireRole('teacher', 'director'),
    requireVerifiedEmail,
  ];
  const enabled: RequestHandler = (_req, _res, next) =>
    opts.enabled
      ? next()
      : next(
          new AppError(
            'Esta plataforma usa videos de Cloudflare Stream: asigna el identificador del video',
            409,
            'VIDEO_UPLOAD_DISABLED',
          ),
        );

  r.post(
    `${base}/uploads`,
    ...common,
    enabled,
    validate({ params: lessonParams, body: createBody }),
    async (req, res) => {
      const p = validated(res, 'params', lessonParams);
      const created = await createVideoUpload(deps, {
        ...p,
        ...(req.body as z.infer<typeof createBody>),
        actor: actorOf(res),
        requestId: requestIdOf(res),
      });
      res.status(201).json(created);
    },
  );

  r.get(
    `${base}/uploads/:uploadId`,
    ...common,
    enabled,
    validate({ params: uploadParams }),
    async (_req, res) => {
      const p = validated(res, 'params', uploadParams);
      res.json(await getVideoUpload(deps, { ...p, actor: actorOf(res) }));
    },
  );

  r.delete(
    `${base}/uploads/:uploadId`,
    ...common,
    enabled,
    validate({ params: uploadParams }),
    async (_req, res) => {
      const p = validated(res, 'params', uploadParams);
      await cancelVideoUpload(deps, { ...p, actor: actorOf(res) });
      res.status(204).end();
    },
  );

  r.post(
    `${base}/uploads/:uploadId/parts`,
    ...common,
    enabled,
    validate({ params: uploadParams, body: partsBody }),
    async (req, res) => {
      const p = validated(res, 'params', uploadParams);
      const { partNumbers } = req.body as z.infer<typeof partsBody>;
      res.json(await presignUploadParts(deps, { ...p, partNumbers, actor: actorOf(res) }));
    },
  );

  r.post(
    `${base}/uploads/:uploadId/complete`,
    ...common,
    enabled,
    validate({ params: uploadParams, body: completeBody }),
    async (req, res) => {
      const p = validated(res, 'params', uploadParams);
      const { parts } = req.body as z.infer<typeof completeBody>;
      res.status(202).json(await completeVideoUpload(deps, { ...p, parts, actor: actorOf(res) }));
    },
  );

  r.delete(base, ...common, validate({ params: lessonParams }), async (_req, res) => {
    const p = validated(res, 'params', lessonParams);
    await removeLessonVideo(deps, { ...p, actor: actorOf(res), requestId: requestIdOf(res) });
    res.status(204).end();
  });

  r.get(
    '/teacher/courses/:courseId/videos',
    ...common,
    validate({ params: courseParams }),
    async (_req, res) => {
      const { courseId } = validated(res, 'params', courseParams);
      res.json({ lessons: await listCourseVideos(deps, { courseId, actor: actorOf(res) }) });
    },
  );

  return r;
}
