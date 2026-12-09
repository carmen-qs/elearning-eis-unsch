import { createHash, timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from 'express';
import { AppError, type Logger } from '@eis/shared';

export interface WebhookBasicCredentials {
  user: string;
  password: string;
}

const BASIC = /^basic\s+([A-Za-z0-9+/]+={0,2})$/i;

const digest = (value: string): Buffer => createHash('sha256').update(value, 'utf8').digest();

/**
 * HTTP Basic opcional para `POST /webhooks/payment` (spec 013, contracts/webhook-basic-auth.md).
 *
 * - Sin credenciales configuradas no hace nada (comportamiento anterior).
 * - Con credenciales, se monta ANTES de leer el cuerpo: un aviso sin autenticación válida recibe 401 sin que
 *   se lea el cuerpo ni se consulte a Culqi (un aviso falso no gasta consultas a la API).
 * - Compara los SHA-256 de «usuario:contraseña» con `timingSafeEqual` (mismo largo siempre: tiempo constante).
 * - Nunca registra la cabecera ni las credenciales; solo el motivo genérico del rechazo.
 * - La re-consulta a Culqi sigue siendo la única que decide el estado del pago.
 */
export function webhookBasicAuth(
  credentials: WebhookBasicCredentials | null,
  logger: Logger,
): RequestHandler {
  if (!credentials) return (_req, _res, next) => next();

  const expected = digest(`${credentials.user}:${credentials.password}`);

  return (req, res, next) => {
    const reason = check(req.headers.authorization, expected);
    if (reason === null) return next();

    const log = (res.locals['log'] as Logger | undefined) ?? logger;
    log.warn(
      { event: 'webhook.auth_rejected', reason },
      'webhook: aviso rechazado por autenticación',
    );
    res.setHeader('WWW-Authenticate', 'Basic realm="culqi-webhook"');
    next(new AppError('Aviso no autorizado', 401, 'UNAUTHORIZED'));
  };
}

/** Devuelve `null` si las credenciales coinciden, o un motivo genérico (sin datos) si no. */
function check(header: string | undefined, expected: Buffer): string | null {
  if (!header) return 'missing';
  const match = BASIC.exec(header.trim());
  if (!match?.[1]) return 'scheme';
  const decoded = Buffer.from(match[1], 'base64').toString('utf8');
  if (!decoded.includes(':')) return 'malformed';
  return timingSafeEqual(digest(decoded), expected) ? null : 'mismatch';
}
