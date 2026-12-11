import { Router, type RequestHandler } from 'express';
import { AppError, requireRole, type AuthContext } from '@eis/shared';
import { DomainError } from '../../domain/errors.js';
import type {
  ApplicationWithUser,
  TeacherApplicationRecord,
} from '../../application/ports/teacher-application-repository.js';
import type { Deps } from '../../application/use-cases/deps.js';
import {
  approveApplication,
  getMyApplication,
  listApplications,
  rejectApplication,
  submitApplication,
} from '../../application/use-cases/teacher-onboarding/index.js';
import { validate, validated } from '../middleware/validate.js';
import {
  applicationBody,
  applicationIdParams,
  applicationsQuery,
  rejectBody,
} from '../schemas/onboarding.js';
import { ctxOf } from './register.routes.js';

/** `TeacherApplication` de openapi.yaml. */
export function toApplication(a: TeacherApplicationRecord) {
  return {
    id: a.id,
    status: a.status,
    specialty: a.specialty,
    bio: a.bio,
    profileUrl: a.profileUrl,
    proposedTitle: a.proposedTitle,
    proposedSummary: a.proposedSummary,
    rejectionReason: a.rejectionReason,
    decidedAt: a.decidedAt ? a.decidedAt.toISOString() : null,
    createdAt: a.createdAt.toISOString(),
  };
}
const withUser = (a: ApplicationWithUser) => ({ ...toApplication(a), user: a.user });

/** Spec 017 (US1): postular para enseñar y la decisión de la Dirección. */
export function teacherApplicationRoutes(deps: Deps, { guard }: { guard: RequestHandler }): Router {
  const r = Router();
  const actor = (res: { locals: Record<string, unknown> }) =>
    (res.locals['auth'] as AuthContext).sub;
  const director = [guard, requireRole('director')];
  r.use(['/teacher-applications', '/director/teacher-applications'], (_req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store');
    next();
  });

  r.get('/teacher-applications/me', guard, async (_req, res) => {
    const out = await getMyApplication(deps, { actorId: actor(res) });
    res.json({
      application: out.application ? toApplication(out.application) : null,
      canApplyAt: out.canApplyAt ? out.canApplyAt.toISOString() : null,
    });
  });

  r.post('/teacher-applications', guard, validate({ body: applicationBody }), async (req, res) => {
    try {
      const app = await submitApplication(deps, {
        actorId: actor(res),
        ...req.body,
        ...ctxOf(req, res),
      });
      res.status(201).json(toApplication(app));
    } catch (e) {
      // El contrato responde 403 aquí: postular es solo para alumnos (la invitación usa 409).
      if (e instanceof DomainError && e.code === 'ALREADY_TEACHER')
        throw new AppError(e.message, 403, e.code);
      throw e;
    }
  });

  r.get(
    '/director/teacher-applications',
    ...director,
    validate({ query: applicationsQuery }),
    async (_req, res) => {
      const q = validated(res, 'query', applicationsQuery);
      const page = await listApplications(deps, {
        actorId: actor(res),
        status: q.status,
        limit: q.limit,
        ...(q.cursor ? { cursor: q.cursor } : {}),
      });
      res.json({ items: page.items.map(withUser), nextCursor: page.nextCursor });
    },
  );

  r.post(
    '/director/teacher-applications/:applicationId/approve',
    ...director,
    validate({ params: applicationIdParams }),
    async (req, res) => {
      const app = await approveApplication(deps, {
        actorId: actor(res),
        applicationId: String(req.params['applicationId']),
        ...ctxOf(req, res),
      });
      res.json(toApplication(app));
    },
  );

  r.post(
    '/director/teacher-applications/:applicationId/reject',
    ...director,
    validate({ params: applicationIdParams, body: rejectBody }),
    async (req, res) => {
      const app = await rejectApplication(deps, {
        actorId: actor(res),
        applicationId: String(req.params['applicationId']),
        reason: req.body.reason,
        ...ctxOf(req, res),
      });
      res.json(toApplication(app));
    },
  );
  return r;
}
