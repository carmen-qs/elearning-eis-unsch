import { isIP } from 'node:net';
import type { Request } from 'express';

/** Valor neutro (columna `inet`) cuando no hay una IP válida. */
export const UNKNOWN_IP = '0.0.0.0';

/**
 * IP del cliente según `trust proxy`. Si no es una IP válida (cabecera manipulada o proxy mal
 * configurado) se devuelve `0.0.0.0` en vez de propagar texto arbitrario a Redis o PostgreSQL.
 */
export function clientIp(req: Pick<Request, 'ip'>): string {
  const ip = req.ip;
  return ip && isIP(ip) !== 0 ? ip : UNKNOWN_IP;
}
