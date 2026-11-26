import { Router } from 'express';
import type { Deps } from '../../application/use-cases/deps.js';
import { forgotPassword } from '../../application/use-cases/forgot-password.js';
import { resetPassword } from '../../application/use-cases/reset-password.js';
import { validate } from '../middleware/validate.js';
import { forgotBody, resetBody } from '../schemas/password.js';
import { ctxOf } from './register.routes.js';

/** US4: recuperación de contraseña por correo. */
export function passwordRoutes(deps: Deps): Router {
  const r = Router();

  // Responde 202 exista o no la cuenta (FR-014).
  r.post('/password/forgot', validate({ body: forgotBody }), async (req, res) => {
    await forgotPassword(deps, { email: req.body.email, ...ctxOf(req, res) });
    res.status(202).end();
  });

  r.post('/password/reset', validate({ body: resetBody }), async (req, res) => {
    await resetPassword(deps, {
      token: req.body.token,
      password: req.body.password,
      ...ctxOf(req, res),
    });
    res.status(204).end();
  });

  return r;
}
