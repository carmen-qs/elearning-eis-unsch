import { Router, type RequestHandler } from 'express';
import { requireRole, type AuthContext } from '@eis/shared';
import type { z } from 'zod';
import type { CourseProgressUseCase } from '../../application/use-cases/course-progress.js';
import type { CompleteLessonUseCase } from '../../application/use-cases/complete-lesson.js';
import type { HeartbeatUseCase } from '../../application/use-cases/heartbeat.js';
import type { PlaybackUseCase } from '../../application/use-cases/playback.js';
import { validate, validated } from '../middleware/validate.js';
import { courseParams, heartbeatBody, playbackParams } from '../schemas/index.js';

import type { AuthRole } from '@eis/shared';
import type {
  TeacherCourseStatsUseCase,
  TopCoursesUseCase,
} from '../../application/use-cases/stats.js';

export interface ProgressRouteDeps {
  playback: PlaybackUseCase;
  heartbeat: HeartbeatUseCase;
  complete: CompleteLessonUseCase;
  course: CourseProgressUseCase;
  stats: TeacherCourseStatsUseCase;
  top: TopCoursesUseCase;
}

const userOf = (res: { locals: Record<string, unknown> }) =>
  (res.locals['auth'] as AuthContext).sub;
const roleOf = (res: { locals: Record<string, unknown> }) =>
  (res.locals['auth'] as AuthContext).role;
const noStore: RequestHandler = (_req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  next();
};

export function progressRoutes(deps: ProgressRouteDeps, guard: RequestHandler): Router {
  const r = Router();
  const student = [noStore, guard, requireRole('student')];

  r.post(
    '/playback/courses/:courseId/lessons/:lessonId',
    // Spec 015: la docente dueña y la Dirección también ven (el caso de uso verifica la propiedad).
    noStore,
    guard,
    requireRole('student', 'teacher', 'director'),
    validate({ params: playbackParams }),
    async (_req, res, next) => {
      try {
        const p = validated(res, 'params', playbackParams);
        const role = roleOf(res);
        res.json(
          await deps.playback.execute({
            userId: userOf(res),
            role: role === 'teacher' || role === 'director' ? role : 'student',
            ...p,
          }),
        );
      } catch (err) {
        next(err);
      }
    },
  );

  // Spec 015 (FR-027): marcar vista una clase sin video.
  r.post(
    '/progress/courses/:courseId/lessons/:lessonId/complete',
    ...student,
    validate({ params: playbackParams }),
    async (_req, res, next) => {
      try {
        const p = validated(res, 'params', playbackParams);
        await deps.complete.execute({ userId: userOf(res), ...p });
        res.status(204).end();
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

  // RF-22: estadísticas agregadas del curso para su docente (o la Dirección). Sin datos personales.
  r.get(
    '/teacher/courses/:courseId/stats',
    noStore,
    guard,
    requireRole('teacher', 'director'),
    validate({ params: courseParams }),
    async (_req, res, next) => {
      try {
        const { courseId } = validated(res, 'params', courseParams);
        const a = res.locals['auth'] as AuthContext;
        res.json(await deps.stats.execute({ userId: a.sub, role: a.role as AuthRole, courseId }));
      } catch (err) {
        next(err);
      }
    },
  );

  // RF-21: cursos con más estudiantes activos (Dirección).
  r.get('/admin/top-courses', noStore, guard, requireRole('director'), async (_req, res, next) => {
    try {
      res.json(await deps.top.execute());
    } catch (err) {
      next(err);
    }
  });

  return r;
}
