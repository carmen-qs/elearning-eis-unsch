import { timingSafeEqual } from 'node:crypto';
import { Router, type RequestHandler } from 'express';
import { AppError, requireRole, type AuthContext } from '@eis/shared';
import type { z } from 'zod';
import type { AskQuestionUseCase } from '../../application/use-cases/ask-question.js';
import type { IngestTranscriptUseCase } from '../../application/use-cases/ingest-transcript.js';
import type { CaptionsAdminUseCase } from '../../application/use-cases/captions-admin.js';
import { verifyStreamSignature } from '../../infrastructure/captions/webhook-signature.js';
import { validate, validated } from '../middleware/validate.js';
import {
  chatBody,
  courseLessonParams,
  courseParams,
  ingestBody,
  lessonParams,
} from '../schemas/index.js';

import type { FrequentQuestionsUseCase } from '../../application/use-cases/frequent-questions.js';

export interface AiRouteDeps {
  ask: AskQuestionUseCase;
  ingest: IngestTranscriptUseCase;
  /** Spec 015: estado y reintento de subtítulos propios (solo con `CAPTIONS_PROVIDER=storage`). */
  captions?: CaptionsAdminUseCase | undefined;
  /** El webhook de Stream solo existe con `CAPTIONS_PROVIDER=cloudflare`. */
  streamWebhook?: boolean;
  frequent: FrequentQuestionsUseCase;
  internalToken: string;
  webhookSecret: string;
}

const tokenMatches = (given: string | undefined, expected: string) => {
  const a = Buffer.from(given ?? '');
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
};

const noStore: RequestHandler = (_req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  next();
};

export function aiRoutes(deps: AiRouteDeps, guard: RequestHandler): Router {
  const r = Router();

  // RF-16: respuesta por Server-Sent Events. Todo lo que puede fallar antes (acceso, límite, validación)
  // sale como error JSON normal; una vez abierto el flujo, los fallos del LLM llegan como evento `error`.
  r.post(
    '/ai/lessons/:lessonId/chat',
    noStore,
    guard,
    requireRole('student'),
    validate({ params: lessonParams, body: chatBody }),
    async (req, res, next) => {
      let events: AsyncIterable<unknown>;
      try {
        const { lessonId } = validated(res, 'params', lessonParams);
        const body = req.body as z.infer<typeof chatBody>;
        events = await deps.ask.prepare({
          userId: (res.locals['auth'] as AuthContext).sub,
          lessonId,
          question: body.question,
        });
      } catch (err) {
        return next(err);
      }
      res.status(200);
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no'); // nginx no debe almacenar el flujo
      res.flushHeaders();
      let closed = false;
      res.on('close', () => {
        closed = true;
      });
      try {
        for await (const e of events as AsyncIterable<{ type: string }>) {
          if (closed) break;
          const { type, ...data } = e;
          res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
        }
      } finally {
        res.end();
      }
    },
  );

  // Ingesta por webhook de Cloudflare Stream (firmado). Cuerpo crudo para verificar la firma.
  r.post('/ai/webhooks/stream', async (req, res, next) => {
    try {
      if (deps.streamWebhook === false) throw new AppError('No encontrado', 404, 'NOT_FOUND');
      const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const ok = verifyStreamSignature({
        secret: deps.webhookSecret,
        header: req.header('webhook-signature'),
        body: raw,
      });
      if (!ok) throw new AppError('No se pudo autenticar el aviso', 401, 'UNAUTHORIZED');
      let uid: unknown;
      try {
        uid = (JSON.parse(raw.toString('utf8')) as { uid?: unknown }).uid;
      } catch {
        uid = undefined;
      }
      if (typeof uid !== 'string' || !/^[A-Za-z0-9]{8,64}$/.test(uid))
        return void res.json({ status: 'ignored' });
      res.json({ status: await deps.ingest.executeByVideo(uid) });
    } catch (err) {
      next(err);
    }
  });

  // Reintento manual o automático de la ingesta (servicio a servicio).
  r.post('/internal/ingest', noStore, validate({ body: ingestBody }), async (req, res, next) => {
    try {
      if (!tokenMatches(req.header('x-internal-token'), deps.internalToken)) {
        throw new AppError('Credencial de servicio inválida', 401, 'UNAUTHORIZED');
      }
      const body = req.body as z.infer<typeof ingestBody>;
      res.json({ status: await deps.ingest.executeByVideo(body.videoUid) });
    } catch (err) {
      next(err);
    }
  });

  // RF-22: preguntas frecuentes de un curso para su docente (o la Dirección); RF-21: todas, para la Dirección.
  r.get(
    '/teacher/courses/:courseId/frequent-questions',
    noStore,
    guard,
    requireRole('teacher', 'director'),
    validate({ params: courseParams }),
    async (_req, res, next) => {
      try {
        const { courseId } = validated(res, 'params', courseParams);
        const a = res.locals['auth'] as AuthContext;
        res.json(await deps.frequent.forCourse({ userId: a.sub, role: a.role, courseId }));
      } catch (err) {
        next(err);
      }
    },
  );
  r.get(
    '/admin/frequent-questions',
    noStore,
    guard,
    requireRole('director'),
    async (_req, res, next) => {
      try {
        res.json(await deps.frequent.forAll());
      } catch (err) {
        next(err);
      }
    },
  );

  // Spec 015: subtítulos automáticos (docente dueña o Dirección).
  const captionsGuard = [noStore, guard, requireRole('teacher', 'director')];
  const actor = (res: { locals: Record<string, unknown> }) => {
    const a = res.locals['auth'] as AuthContext;
    return { userId: a.sub, role: a.role as 'teacher' | 'director' };
  };
  r.get(
    '/teacher/courses/:courseId/captions',
    ...captionsGuard,
    validate({ params: courseParams }),
    async (_req, res, next) => {
      try {
        if (!deps.captions) throw new AppError('No encontrado', 404, 'NOT_FOUND');
        const { courseId } = validated(res, 'params', courseParams);
        res.json(await deps.captions.status({ ...actor(res), courseId }));
      } catch (err) {
        next(err);
      }
    },
  );
  r.post(
    '/teacher/courses/:courseId/lessons/:lessonId/captions/retry',
    ...captionsGuard,
    validate({ params: courseLessonParams }),
    async (_req, res, next) => {
      try {
        if (!deps.captions) throw new AppError('No encontrado', 404, 'NOT_FOUND');
        const p = validated(res, 'params', courseLessonParams);
        await deps.captions.retry({ ...actor(res), ...p });
        res.status(202).json({ status: 'pending' });
      } catch (err) {
        next(err);
      }
    },
  );

  return r;
}
