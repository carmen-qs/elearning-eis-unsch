import { Router, type RequestHandler } from 'express';
import { requireRole, type AuthContext } from '@eis/shared';
import type { z } from 'zod';
import type { CourseProgressUseCase } from '../../application/use-cases/course-progress.js';
import type { HeartbeatUseCase } from '../../application/use-cases/heartbeat.js';
import type { PlaybackUseCase } from '../../application/use-cases/playback.js';
import { validate, validated } from '../middleware/validate.js';
import { courseParams, heartbeatBody, playbackParams } from '../schemas/index.js';

export interface ProgressRouteDeps {
  playback: PlaybackUseCase;
  heartbeat: HeartbeatUseCase;
  course: CourseProgressUseCase;
}

const userOf = (res: { locals: Record<string, unknown> }) =>
  (res.locals['auth'] as AuthContext).sub;
const noStore: RequestHandler = (_req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  next();
};

export function progressRoutes(deps: ProgressRouteDeps, guard: RequestHandler): Router {
  const r = Router();
  const student = [noStore, guard, requireRole('student')];

  r.post(
    '/playback/courses/:courseId/lessons/:lessonId',
    ...student,
    validate({ params: playbackParams }),
    async (_req, res, next) => {
      try {
        const p = validated(res, 'params', playbackParams);
        res.json(await deps.playback.execute({ userId: userOf(res), ...p }));
      } catch (err) {
        next(err);
      }
    },
  );

  r.post(
    '/progress/heartbeat',
    ...student,
    validate({ body: heartbeatBody }),
    async (req, res, next) => {
      try {
        const b = req.body as z.infer<typeof heartbeatBody>;
        await deps.heartbeat.execute({ userId: userOf(res), ...b });
        res.status(204).end();
      } catch (err) {
        next(err);
      }
    },
  );

  r.get(
    '/progress/courses/:courseId',
    ...student,
    validate({ params: courseParams }),
    async (_req, res, next) => {
      try {
        const { courseId } = validated(res, 'params', courseParams);
        res.json(await deps.course.execute(userOf(res), courseId));
      } catch (err) {
        next(err);
      }
    },
  );

  return r;
}
