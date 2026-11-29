import { createHmac, timingSafeEqual } from 'node:crypto';

/** HMAC-SHA256 en hex del cuerpo crudo. */
export const signBody = (secret: string, body: Buffer) =>
  createHmac('sha256', secret).update(body).digest('hex');

/** Comparación en tiempo constante; acepta el prefijo `sha256=`. */
export function validSignature(secret: string, body: Buffer, header: string | undefined): boolean {
  if (!secret || !header) return false;
  const given = header
    .replace(/^sha256=/i, '')
    .trim()
    .toLowerCase();
  const expected = signBody(secret, body);
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
