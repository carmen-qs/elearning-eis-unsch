import { Router, type Request, type Response } from 'express';
import { register } from '../../application/use-cases/register.js';
import { resendVerification, verifyEmail } from '../../application/use-cases/verify-email.js';
import type { Deps } from '../../application/use-cases/deps.js';
import { clientIp } from '../client-ip.js';
import { validate } from '../middleware/validate.js';
import { toPublicUser, type Ctx } from '../presenters.js';
import { emailBody, registerBody, tokenBody } from '../schemas/register.js';

export const ctxOf = (req: Request, res: Response): Ctx => ({
  ip: clientIp(req),
  requestId: String(res.locals['requestId'] ?? 'unknown'),
});

/** US1: registro y verificación de correo. */
export function registerRoutes(deps: Deps): Router {
  const r = Router();

  r.post('/register', validate({ body: registerBody }), async (req, res) => {
    const user = await register(deps, { ...req.body, ...ctxOf(req, res) });
    res.status(201).json(toPublicUser(user));
  });

  r.post('/verify-email', validate({ body: tokenBody }), async (req, res) => {
    await verifyEmail(deps, { token: req.body.token, ...ctxOf(req, res) });
    res.status(204).end();
  });

  r.post('/verify-email/resend', validate({ body: emailBody }), async (req, res) => {
    await resendVerification(deps, { email: req.body.email, ...ctxOf(req, res) });
    res.status(202).end();
  });

  return r;
}
