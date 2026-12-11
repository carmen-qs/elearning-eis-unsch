import { Router, type RequestHandler } from 'express';
import { requireRole, type AuthContext } from '@eis/shared';
import type { TeacherInvitationRecord } from '../../application/ports/teacher-invitation-repository.js';
import type { Deps } from '../../application/use-cases/deps.js';
import {
  inviteTeacher,
  listInvitations,
  listOnboardingEvents,
  listTeachers,
  removeTeacherRole,
  resendInvitation,
  revokeInvitation,
  withEffectiveStatus,
} from '../../application/use-cases/teacher-onboarding/index.js';
import { validate, validated } from '../middleware/validate.js';
import { toPublicUser } from '../presenters.js';
import { userIdParams } from '../schemas/admin.js';
import {
  invitationIdParams,
  invitationsQuery,
  onboardingEventsQuery,
  inviteBody,
  teachersQuery,
} from '../schemas/onboarding.js';
import { ctxOf } from './register.routes.js';

const iso = (d: Date | null) => (d ? d.toISOString() : null);

/** `TeacherInvitation` de openapi.yaml: sin el hash del token. */
export function toInvitation(i: TeacherInvitationRecord) {
  return {
    id: i.id,
    name: i.name,
    email: i.email,
    status: i.status,
    expiresAt: i.expiresAt.toISOString(),
    resendCount: i.resendCount,
    lastSentAt: i.lastSentAt.toISOString(),
    acceptedAt: iso(i.acceptedAt),
    revokedAt: iso(i.revokedAt),
    createdAt: i.createdAt.toISOString(),
  };
}

/** Spec 017 (US2): invitaciones y docentes, solo Dirección. */
export function directorTeacherRoutes(deps: Deps, { guard }: { guard: RequestHandler }): Router {
  const r = Router();
  const director = [guard, requireRole('director')];
  const actor = (res: { locals: Record<string, unknown> }) =>
    (res.locals['auth'] as AuthContext).sub;
  r.use('/director', (_req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store');
    next();
  });

  r.post(
    '/director/teacher-invitations',
    ...director,
    validate({ body: inviteBody }),
    async (req, res) => {
      const inv = await inviteTeacher(deps, {
        actorId: actor(res),
        name: req.body.name,
        email: req.body.email,
        ...ctxOf(req, res),
      });
      res.status(201).json(toInvitation(withEffectiveStatus(deps, inv)));
    },
  );

  r.get(
    '/director/onboarding-events',
    ...director,
    validate({ query: onboardingEventsQuery }),
    async (_req, res) => {
      const q = validated(res, 'query', onboardingEventsQuery);
      const page = await listOnboardingEvents(deps, {
        actorId: actor(res),
        limit: q.limit,
        ...(q.userId ? { userId: q.userId } : {}),
        ...(q.type ? { type: q.type } : {}),
        ...(q.cursor ? { cursor: q.cursor } : {}),
      });
      res.json({
        items: page.items.map((e) => ({ ...e, createdAt: e.createdAt.toISOString() })),
        nextCursor: page.nextCursor,
      });
    },
  );

  r.get(
    '/director/teacher-invitations',
    ...director,
    validate({ query: invitationsQuery }),
    async (_req, res) => {
      const q = validated(res, 'query', invitationsQuery);
      const page = await listInvitations(deps, {
        actorId: actor(res),
        limit: q.limit,
        ...(q.status ? { status: q.status } : {}),
        ...(q.cursor ? { cursor: q.cursor } : {}),
      });
      res.json({ items: page.items.map(toInvitation), nextCursor: page.nextCursor });
    },
  );

  for (const [action, fn] of [
    ['resend', resendInvitation],
    ['revoke', revokeInvitation],
  ] as const) {
    r.post(
      `/director/teacher-invitations/:invitationId/${action}`,
      ...director,
      validate({ params: invitationIdParams }),
      async (req, res) => {
        const inv = await fn(deps, {
          actorId: actor(res),
          invitationId: validated(res, 'params', invitationIdParams).invitationId,
          ...ctxOf(req, res),
        });
        res.json(toInvitation(withEffectiveStatus(deps, inv)));
      },
    );
  }

  r.get(
    '/director/teachers',
    ...director,
    validate({ query: teachersQuery }),
    async (_req, res) => {
      const q = validated(res, 'query', teachersQuery);
      const page = await listTeachers(deps, {
        actorId: actor(res),
        limit: q.limit,
        ...(q.q ? { q: q.q } : {}),
        ...(q.cursor ? { cursor: q.cursor } : {}),
      });
      res.json({
        items: page.items.map((t) => ({ ...t, since: t.since.toISOString() })),
        nextCursor: page.nextCursor,
      });
    },
  );

  r.delete(
    '/director/teachers/:userId',
    ...director,
    validate({ params: userIdParams }),
    async (req, res) => {
      const user = await removeTeacherRole(deps, {
        actorId: actor(res),
        userId: validated(res, 'params', userIdParams).userId,
        ...ctxOf(req, res),
      });
      res.json({ user: toPublicUser(user) });
    },
  );
  return r;
}
