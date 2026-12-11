import { Router, type CookieOptions, type RequestHandler, type Response } from 'express';
import type { AuthContext } from '@eis/shared';
import { getMe } from '../../application/use-cases/get-me.js';
import { login, type LoginResult } from '../../application/use-cases/login.js';
import { logout } from '../../application/use-cases/logout.js';
import { refresh } from '../../application/use-cases/refresh.js';
import type { Deps } from '../../application/use-cases/deps.js';
import { REFRESH_TTL_SECONDS } from '../../domain/session.js';
import { validate } from '../middleware/validate.js';
import { toPublicUser } from '../presenters.js';
import { loginBody, refreshCookies } from '../schemas/session.js';
import { ctxOf } from './register.routes.js';

export interface SessionRoutesOptions {
  guard: RequestHandler;
  cookieSecure: boolean;
}

const COOKIE = 'refresh_token';

/** Cookie de renovación de una sesión nueva (inicio de sesión o, en la spec 017, aceptar una invitación). */
export function setRefreshCookie(res: Response, refreshToken: string, cookieSecure: boolean) {
  res.cookie(COOKIE, refreshToken, {
    httpOnly: true,
    secure: cookieSecure,
    sameSite: 'strict',
    path: '/api/auth',
    maxAge: REFRESH_TTL_SECONDS * 1000,
  });
}

/** Cuerpo de respuesta de una sesión nueva. */
export function sessionBody(out: LoginResult) {
  return {
    accessToken: out.accessToken,
    tokenType: 'Bearer',
    expiresIn: out.expiresIn,
    user: toPublicUser(out.user),
    evictedSessions: out.evictedSessions.map((s) => ({
      id: s.id,
      device: s.device,
      createdAt: s.createdAt.toISOString(),
    })),
  };
}

/** US2: inicio, renovación y cierre de sesión, cuenta actual y JWKS. */
export function sessionRoutes(deps: Deps, { guard, cookieSecure }: SessionRoutesOptions): Router {
  const r = Router();
  const base: CookieOptions = {
    httpOnly: true,
    secure: cookieSecure,
    sameSite: 'strict',
    path: '/api/auth',
  };

  r.post('/login', validate({ body: loginBody }), async (req, res) => {
    const out = await login(deps, {
      ...req.body,
      userAgent: req.get('user-agent'),
      ...ctxOf(req, res),
    });
    setRefreshCookie(res, out.refreshToken, cookieSecure);
    res.json(sessionBody(out));
  });

  r.post('/refresh', validate({ cookies: refreshCookies }), async (req, res) => {
    const out = await refresh(deps, { refreshToken: req.cookies?.[COOKIE], ...ctxOf(req, res) });
    // En una rotación concurrente (ventana de gracia) la cookie nueva viaja en la otra respuesta.
    if (out.refreshToken) {
      res.cookie(COOKIE, out.refreshToken, { ...base, maxAge: REFRESH_TTL_SECONDS * 1000 });
    }
    res.json({ accessToken: out.accessToken, tokenType: 'Bearer', expiresIn: out.expiresIn });
  });

  r.post('/logout', guard, async (req, res) => {
    const auth = res.locals['auth'] as AuthContext;
    await logout(deps, { userId: auth.sub, sid: auth.sid, ...ctxOf(req, res) });
    res.clearCookie(COOKIE, base);
    res.status(204).end();
  });

  r.get('/me', guard, async (_req, res) => {
    const auth = res.locals['auth'] as AuthContext;
    res.json(toPublicUser(await getMe(deps, { userId: auth.sub })));
  });

  r.get('/.well-known/jwks.json', async (_req, res) => {
    res.set('Cache-Control', 'public, max-age=300').json(await deps.tokens.jwks());
  });

  return r;
}
