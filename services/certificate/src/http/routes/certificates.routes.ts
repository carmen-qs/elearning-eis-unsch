import { Router, type RequestHandler } from 'express';
import { requireRole, type AuthContext } from '@eis/shared';
import type {
  DownloadCertificateUseCase,
  ListMyCertificatesUseCase,
  VerifyCertificateUseCase,
} from '../../application/use-cases/queries.js';
import { validate, validated } from '../middleware/validate.js';
import { codeParams } from '../schemas/index.js';

export interface CertificateRouteDeps {
  verify: VerifyCertificateUseCase;
  list: ListMyCertificatesUseCase;
  download: DownloadCertificateUseCase;
}

const userOf = (res: { locals: Record<string, unknown> }) =>
  (res.locals['auth'] as AuthContext).sub;
const noStore: RequestHandler = (_req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  next();
};

export function certificateRoutes(deps: CertificateRouteDeps, guard: RequestHandler): Router {
  const r = Router();

  // Pública (RF-19): el borde la puede cachear 60 s; los errores nunca se cachean.
  r.get('/certificates/verify/:code', validate({ params: codeParams }), async (_req, res, next) => {
    try {
      const { code } = validated(res, 'params', codeParams);
      const body = await deps.verify.execute(code);
      res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=60');
      res.json(body);
    } catch (err) {
      next(err);
    }
  });

  const student = [noStore, guard, requireRole('student')];
  r.get('/certificates/me', ...student, async (_req, res, next) => {
    try {
      res.json(await deps.list.execute(userOf(res)));
    } catch (err) {
      next(err);
    }
  });

  r.get(
    '/certificates/:code/pdf',
    ...student,
    validate({ params: codeParams }),
    async (_req, res, next) => {
      try {
        const { code } = validated(res, 'params', codeParams);
        const { code: canonical, pdf } = await deps.download.execute(userOf(res), code);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="certificado-${canonical}.pdf"`);
        res.send(Buffer.from(pdf));
      } catch (err) {
        next(err);
      }
    },
  );

  return r;
}
