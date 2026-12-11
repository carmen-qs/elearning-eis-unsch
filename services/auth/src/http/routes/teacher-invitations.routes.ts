import { Router, type RequestHandler } from 'express';
import type { AuthContext } from '@eis/shared';
import type { Deps } from '../../application/use-cases/deps.js';
import {
  acceptInvitation,
  getInvitation,
} from '../../application/use-cases/teacher-onboarding/index.js';
import { validate, validated } from '../middleware/validate.js';
import { acceptBody, invitationTokenParams } from '../schemas/onboarding.js';
import { ctxOf } from './register.routes.js';
import { sessionBody, setRefreshCookie } from './session.routes.js';

/** La sesión es opcional: con un token de acceso se valida; sin él la petición sigue como anónima. */
const optional =
  (guard: RequestHandler): RequestHandler =>
  (req, res, next) =>
    req.get('authorization') ? guard(req, res, next) : next();

/** Spec 017 (US2): enlace público de invitación. Máx. 10 intentos cada 15 min por IP. */
export function teacherInvitationRoutes(
  deps: Deps,
  { guard, cookieSecure }: { guard: RequestHandler; cookieSecure: boolean },
): Router {
  const r = Router();
  r.use('/invitations', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  r.get('/invitations/:token', validate({ params: invitationTokenParams }), async (req, res) => {
    const out = await getInvitation(deps, {
      token: validated(res, 'params', invitationTokenParams).token,
      ...ctxOf(req, res),
    });
    res.json({ ...out, expiresAt: out.expiresAt.toISOString() });
  });

  r.post(
    '/invitations/:token/accept',
    optional(guard),
    validate({ params: invitationTokenParams, body: acceptBody }),
    async (req, res) => {
      const auth = res.locals['auth'] as AuthContext | undefined;
      const out = await acceptInvitation(deps, {
        token: validated(res, 'params', invitationTokenParams).token,
        actorId: auth?.sub,
        name: req.body.name,
        password: req.body.password,
        userAgent: req.get('user-agent'),
        ...ctxOf(req, res),
      });
      setRefreshCookie(res, out.refreshToken, cookieSecure);
      res.json(sessionBody(out));
    },
  );
  return r;
}
