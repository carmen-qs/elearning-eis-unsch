import { generateKeyPairSync, verify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CloudFrontVideoSigner } from '../../../src/infrastructure/video/cloudfront-signer.js';

const keys = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const now = new Date('2026-12-01T12:00:00Z');
const VIDEO = 'a'.repeat(32);

/** CloudFront usa base64 con `+=/` cambiados por `-_~`. */
const unCloudFront = (s: string) => s.replace(/-/g, '+').replace(/_/g, '=').replace(/~/g, '/');

function verifyCanned(signed: string, publicKey: string) {
  const u = new URL(signed);
  const expires = Number(u.searchParams.get('Expires'));
  const signature = Buffer.from(unCloudFront(u.searchParams.get('Signature')!), 'base64');
  const resource = `${u.origin}${u.pathname}`;
  const policy = JSON.stringify({
    Statement: [{ Resource: resource, Condition: { DateLessThan: { 'AWS:EpochTime': expires } } }],
  });
  return {
    ok: verify('RSA-SHA1', Buffer.from(policy), publicKey, signature),
    expires,
    keyPairId: u.searchParams.get('Key-Pair-Id'),
    path: u.pathname,
    host: u.host,
  };
}

describe('CloudFrontVideoSigner', () => {
  const signer = new CloudFrontVideoSigner({
    domain: 'd111111abcdef8.cloudfront.net',
    keyPairId: 'K2JCJMDEHXQW5F',
    privateKey: keys.privateKey,
  });

  it('firma video y subtítulos con política canned verificable de 15 min', async () => {
    const r = await signer.sign(VIDEO, 900, now);
    expect(r.kind).toBe('file');
    expect(r.embedUrl).toBeNull();
    expect(r.expiresAt.getTime() - now.getTime()).toBe(900_000);
    const v = verifyCanned(r.url, keys.publicKey);
    expect(v).toMatchObject({
      ok: true,
      expires: Math.floor(now.getTime() / 1000) + 900,
      keyPairId: 'K2JCJMDEHXQW5F',
      path: `/videos/${VIDEO}/video`,
      host: 'd111111abcdef8.cloudfront.net',
    });
    const c = verifyCanned(r.captionsUrl!, keys.publicKey);
    expect(c).toMatchObject({ ok: true, path: `/videos/${VIDEO}/captions.es.vtt` });
  });

  it('acepta la llave con saltos de línea escapados (como llega de SSM en una variable)', async () => {
    const escaped = new CloudFrontVideoSigner({
      domain: 'd1.cloudfront.net',
      keyPairId: 'K1',
      privateKey: keys.privateKey.replace(/\n/g, '\\n'),
    });
    const r = await escaped.sign(VIDEO, 60, now);
    expect(verifyCanned(r.url, keys.publicKey).ok).toBe(true);
  });

  it('un id de video inválido no se firma', async () => {
    await expect(signer.sign('../otro', 900, now)).rejects.toThrow();
  });

  it('una llave inválida falla sin revelar la llave en el error', async () => {
    const secret = 'no-es-una-llave-SECRETA-123';
    const bad = new CloudFrontVideoSigner({
      domain: 'd.cloudfront.net',
      keyPairId: 'K',
      privateKey: secret,
    });
    const err = (await bad.sign(VIDEO, 60, now).catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(Error);
    expect(`${err.message} ${err.stack}`).not.toContain(secret);
  });
});
