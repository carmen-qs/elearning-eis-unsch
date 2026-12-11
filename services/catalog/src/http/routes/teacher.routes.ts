import { Router } from 'express';
import type { RequestHandler } from 'express';
import { requireRole, requireVerifiedEmail, type AuthContext } from '@eis/shared';
import {
  createCourse,
  discardDraft,
  getDraft,
  getMyCourse,
  listMyCourses,
  replaceSyllabus,
  submitCourse,
  updateCourse,
  withdrawSubmission,
  type Actor,
  type TeacherDeps,
} from '../../application/use-cases/teacher/index.js';
import type { CacheHeaders } from '../middleware/cache-headers.js';
import { requireTokenName } from '../middleware/require-token-name.js';
import { validate, validated } from '../middleware/validate.js';
import {
  courseIdParams,
  createCourseBody,
  myCoursesQuery,
  syllabusBody,
  updateCourseBody,
} from '../schemas/teacher.js';

const actorOf = (res: { locals: Record<string, unknown> }): Actor => {
  const auth = res.locals['auth'] as AuthContext;
  return { id: auth.sub, name: auth.name ?? '' };
};
const requestIdOf = (res: { locals: Record<string, unknown> }) =>
  String(res.locals['requestId'] ?? '');

/**
 * US2: gestión de cursos por el docente. Todo exige sesión (`auth-guard`) y rol docente; las
 * escrituras además correo verificado y el claim `name`. El docente dueño es siempre el `sub` del
 * token. Nunca se cachean (`private, no-store`).
 */
export function teacherRoutes(
  deps: TeacherDeps,
  { guard, headers }: { guard: RequestHandler; headers: CacheHeaders },
): Router {
  const r = Router();
  r.use('/teacher', headers.noStore, guard, requireRole('teacher'));
  const write = [requireVerifiedEmail, requireTokenName];

  r.get('/teacher/courses', validate({ query: myCoursesQuery }), async (_req, res) => {
    const q = validated(res, 'query', myCoursesQuery);
    const page = await listMyCourses(deps, {
      teacherId: actorOf(res).id,
      ...(q.status ? { status: q.status } : {}),
      ...(q.cursor ? { cursor: q.cursor } : {}),
      limit: q.limit,
    });
    res.json(page);
  });

  r.post('/teacher/courses', ...write, validate({ body: createCourseBody }), async (req, res) => {
    const course = await createCourse(deps, {
      actor: actorOf(res),
      requestId: requestIdOf(res),
      ...req.body,
    });
    res.status(201).json(course);
  });

  r.get('/teacher/courses/:courseId', validate({ params: courseIdParams }), async (_req, res) => {
    const { courseId } = validated(res, 'params', courseIdParams);
    res.json(await getMyCourse(deps, { teacherId: actorOf(res).id, courseId }));
  });

  r.patch(
    '/teacher/courses/:courseId',
    ...write,
    validate({ params: courseIdParams, body: updateCourseBody }),
    async (req, res) => {
      const { courseId } = validated(res, 'params', courseIdParams);
      const { version, ...patch } = req.body;
      res.json(
        await updateCourse(deps, {
          actor: actorOf(res),
          requestId: requestIdOf(res),
          courseId,
          version,
          patch,
        }),
      );
    },
  );

  r.put(
    '/teacher/courses/:courseId/syllabus',
    ...write,
    validate({ params: courseIdParams, body: syllabusBody }),
    async (req, res) => {
      const { courseId } = validated(res, 'params', courseIdParams);
      res.json(
        await replaceSyllabus(deps, {
          actor: actorOf(res),
          requestId: requestIdOf(res),
          courseId,
          version: req.body.version,
          sections: req.body.sections,
        }),
      );
    },
  );

  r.post(
    '/teacher/courses/:courseId/submit',
    ...write,
    validate({ params: courseIdParams }),
    async (_req, res) => {
      const { courseId } = validated(res, 'params', courseIdParams);
      res.json(
        await submitCourse(deps, { actor: actorOf(res), requestId: requestIdOf(res), courseId }),
      );
    },
  );

  r.post(
    '/teacher/courses/:courseId/withdraw',
    ...write,
    validate({ params: courseIdParams }),
    async (_req, res) => {
      const { courseId } = validated(res, 'params', courseIdParams);
      res.json(
        await withdrawSubmission(deps, {
          actor: actorOf(res),
          requestId: requestIdOf(res),
          courseId,
        }),
      );
    },
  );

  // Spec 017 (US7): versión en borrador de un curso vivo.
  r.get(
    '/teacher/courses/:courseId/draft',
    validate({ params: courseIdParams }),
    async (_req, res) => {
      const { courseId } = validated(res, 'params', courseIdParams);
      res.json(
        await getDraft(deps, { actor: actorOf(res), requestId: requestIdOf(res), courseId }),
      );
    },
  );

  r.delete(
    '/teacher/courses/:courseId/draft',
    ...write,
    validate({ params: courseIdParams }),
    async (_req, res) => {
      const { courseId } = validated(res, 'params', courseIdParams);
      await discardDraft(deps, { actor: actorOf(res), requestId: requestIdOf(res), courseId });
      res.status(204).end();
    },
  );

  return r;
}
