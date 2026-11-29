import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Firma de los webhooks de Cloudflare Stream: cabecera `Webhook-Signature: time=<epoch>,sig1=<hex>` con
 * `sig1 = HMAC-SHA256(secreto, "<time>.<cuerpo>")`. Se rechazan firmas viejas (anti-repetición).
 */
export function verifyStreamSignature(opts: {
  secret: string;
  header: string | undefined;
  body: Buffer;
  now?: Date;
  toleranceSeconds?: number;
}): boolean {
  if (!opts.secret || !opts.header) return false;
  const parts = Object.fromEntries(
    opts.header.split(',').map((p) => p.trim().split('=') as [string, string]),
  );
  const time = Number(parts['time']);
  const sig = parts['sig1'];
  if (!Number.isFinite(time) || !sig) return false;
  const nowS = Math.floor((opts.now ?? new Date()).getTime() / 1000);
  if (Math.abs(nowS - time) > (opts.toleranceSeconds ?? 300)) return false;
  const expected = createHmac('sha256', opts.secret)
    .update(`${time}.`)
    .update(opts.body)
    .digest('hex');
  const a = Buffer.from(sig.toLowerCase());
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const signStreamBody = (secret: string, time: number, body: Buffer) =>
  `time=${time},sig1=${createHmac('sha256', secret).update(`${time}.`).update(body).digest('hex')}`;
