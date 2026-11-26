import { Router } from 'express';
import type { RequestHandler } from 'express';
import type { AuthContext } from '@eis/shared';
import { changeRole } from '../../application/use-cases/change-role.js';
import type { Deps } from '../../application/use-cases/deps.js';
import { listSessions } from '../../application/use-cases/list-sessions.js';
import { listSecurityEvents } from '../../application/use-cases/list-security-events.js';
import { requireRole } from '../middleware/require-role.js';
import { validate } from '../middleware/validate.js';
import { toPublicUser } from '../presenters.js';
import { changeRoleBody, pageQuery, securityEventsQuery, userIdParams } from '../schemas/admin.js';
import { ctxOf } from './register.routes.js';

/** US7: administración (solo Dirección). El guard autentica y `requireRole` autoriza. */
export function adminRoutes(deps: Deps, { guard }: { guard: RequestHandler }): Router {
  const r = Router();
  const director = [guard, requireRole('director')];

  r.put(
    '/users/:userId/role',
    ...director,
    validate({ params: userIdParams, body: changeRoleBody }),
    async (req, res) => {
      const auth = res.locals['auth'] as AuthContext;
      const user = await changeRole(deps, {
        actorId: auth.sub,
        targetId: req.params['userId'] as string,
        role: req.body.role,
        ...ctxOf(req, res),
      });
      res.json(toPublicUser(user));
    },
  );

  r.get(
    '/security-events',
    ...director,
    validate({ query: securityEventsQuery }),
    async (_req, res) => {
      const auth = res.locals['auth'] as AuthContext;
      const q = res.locals['valid_query'] as ReturnType<typeof securityEventsQuery.parse>;
      const page = await listSecurityEvents(deps, { actorId: auth.sub, ...q });
      res.json({
        items: page.items.map((e) => ({
          id: e.id,
          type: e.type,
          userId: e.userId ?? null,
          ip: e.ip,
          requestId: e.requestId,
          metadata: e.metadata ?? {},
          createdAt: e.createdAt.toISOString(),
        })),
        nextCursor: page.nextCursor,
      });
    },
  );

  r.get(
    '/users/:userId/sessions',
    ...director,
    validate({ params: userIdParams, query: pageQuery }),
    async (req, res) => {
      const auth = res.locals['auth'] as AuthContext;
      const q = res.locals['valid_query'] as ReturnType<typeof pageQuery.parse>;
      const page = await listSessions(deps, {
        actorId: auth.sub,
        userId: req.params['userId'] as string,
        ...q,
      });
      res.json({
        items: page.items.map((s) => ({
          id: s.id,
          device: s.device,
          ip: s.ip,
          country: s.country,
          createdAt: s.createdAt.toISOString(),
          endedAt: s.endedAt?.toISOString() ?? null,
          endReason: s.endReason,
          suspicious: s.suspicious,
          suspiciousAt: s.suspiciousAt?.toISOString() ?? null,
        })),
        nextCursor: page.nextCursor,
      });
    },
  );

  return r;
}
