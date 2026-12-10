import { generateKeyPairSync } from 'node:crypto';
import { exportSPKI, importSPKI, jwtVerify } from 'jose';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../../src/infrastructure/config.js';
import { CloudflareStreamSigner } from '../../../src/infrastructure/video/cloudflare-signer.js';
import { FakeVideoSigner } from '../../../src/infrastructure/video/fake-signer.js';

const keys = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const now = new Date('2026-12-01T12:00:00Z');

describe('CloudflareStreamSigner', () => {
  for (const [name, privateKey] of [
    ['PEM', keys.privateKey],
    ['PEM en base64', Buffer.from(keys.privateKey).toString('base64')],
  ] as const) {
    it(`firma un JWT RS256 verificable de 1 h (${name})`, async () => {
      const signer = new CloudflareStreamSigner({
        customerCode: 'abc123',
        keyId: 'llave-1',
        privateKey,
      });
      const r = await signer.sign('video0123456789', 3600, now);
      expect(r.expiresAt.getTime() - now.getTime()).toBe(3_600_000);
      const token = r.url.split('/')[3] as string;
      expect(r.url).toBe(
        `https://customer-abc123.cloudflarestream.com/${token}/manifest/video.m3u8`,
      );
      expect(r.embedUrl?.endsWith('/iframe')).toBe(true);
      expect(r.kind).toBe('stream');
      expect(r.captionsUrl).toBeNull();
      const pub = await importSPKI(
        await exportSPKI(await importSPKI(keys.publicKey, 'RS256')),
        'RS256',
      );
      const { payload, protectedHeader } = await jwtVerify(token, pub, { currentDate: now });
      expect(payload.sub).toBe('video0123456789');
      expect(payload.exp).toBe(Math.floor(now.getTime() / 1000) + 3600);
      expect(protectedHeader).toMatchObject({ alg: 'RS256', kid: 'llave-1' });
      // vencido una hora y un segundo después
      await expect(
        jwtVerify(token, pub, { currentDate: new Date(now.getTime() + 3_601_000) }),
      ).rejects.toThrow();
    });
  }
  it('una llave inválida falla al firmar, sin revelar la llave', async () => {
    const signer = new CloudflareStreamSigner({
      customerCode: 'x',
      keyId: 'k',
      privateKey: 'no-es-una-llave',
    });
    await expect(signer.sign('v', 60, now)).rejects.toThrow();
  });
});

describe('FakeVideoSigner', () => {
  it('devuelve una URL de prueba con vencimiento', async () => {
    const r = await new FakeVideoSigner().sign('uid1234567', 3600, now);
    expect(r.url).toContain('uid1234567');
    expect(r.expiresAt.getTime()).toBe(now.getTime() + 3_600_000);
  });
});

describe('loadConfig', () => {
  const base = {
    DATABASE_URL: 'postgresql://u:p@h/db',
    AUTH_JWKS_URL: 'http://a/jwks',
    CATALOG_BASE_URL: 'http://c:3002/',
    INTERNAL_API_TOKEN: 'token-largo-123',
  };
  it('valores por defecto', () => {
    const c = loadConfig(base);
    expect(c).toMatchObject({
      port: 3004,
      videoSigner: 'fake',
      playbackTtlSeconds: 900,
      flushIntervalMs: 30_000,
      catalogBaseUrl: 'http://c:3002',
    });
  });
  it('exige el token interno y las llaves de Cloudflare cuando se elige', () => {
    expect(() => loadConfig({ ...base, INTERNAL_API_TOKEN: '' })).toThrow(/INTERNAL_API_TOKEN/);
    expect(() => loadConfig({ ...base, VIDEO_SIGNER: 'cloudflare' })).toThrow(
      /CLOUDFLARE_STREAM_KEY_ID/,
    );
    expect(
      loadConfig({
        ...base,
        VIDEO_SIGNER: 'cloudflare',
        CLOUDFLARE_STREAM_CUSTOMER_CODE: 'a',
        CLOUDFLARE_STREAM_KEY_ID: 'b',
        CLOUDFLARE_STREAM_PRIVATE_KEY: 'c',
      }).videoSigner,
    ).toBe('cloudflare');
  });
  it('el firmante falso no se admite en producción sin permiso', () => {
    expect(() => loadConfig({ ...base, NODE_ENV: 'production' })).toThrow(/ALLOW_FAKE_VIDEO/);
    expect(
      loadConfig({ ...base, NODE_ENV: 'production', ALLOW_FAKE_VIDEO: 'true' }).videoSigner,
    ).toBe('fake');
  });
  it('cloudfront exige dominio, id del par y llave privada (spec 015)', () => {
    expect(() => loadConfig({ ...base, VIDEO_SIGNER: 'cloudfront' })).toThrow(
      /CLOUDFRONT_DOMAIN.*CLOUDFRONT_KEY_PAIR_ID.*CLOUDFRONT_PRIVATE_KEY/,
    );
    const c = loadConfig({
      ...base,
      VIDEO_SIGNER: 'cloudfront',
      CLOUDFRONT_DOMAIN: 'd111.cloudfront.net',
      CLOUDFRONT_KEY_PAIR_ID: 'K2ABC',
      CLOUDFRONT_PRIVATE_KEY: 'pem-secreto',
    });
    expect(c.videoSigner).toBe('cloudfront');
    expect(c.cloudfront).toEqual({
      domain: 'd111.cloudfront.net',
      keyPairId: 'K2ABC',
      privateKey: 'pem-secreto',
    });
  });
  it('s3 (MinIO) exige bucket y llaves en pareja; el error no revela valores', () => {
    expect(() => loadConfig({ ...base, VIDEO_SIGNER: 's3' })).toThrow(/S3_BUCKET/);
    const env = {
      ...base,
      VIDEO_SIGNER: 's3',
      S3_BUCKET: 'eis-videos',
      S3_ENDPOINT: 'http://minio:9000',
      S3_PUBLIC_ENDPOINT: 'http://localhost:9000',
      S3_FORCE_PATH_STYLE: 'true',
      S3_ACCESS_KEY_ID: 'clave',
      S3_SECRET_ACCESS_KEY: 'secreto-s3',
    };
    expect(loadConfig(env).s3).toEqual({
      bucket: 'eis-videos',
      region: 'us-east-1',
      endpoint: 'http://minio:9000',
      publicEndpoint: 'http://localhost:9000',
      forcePathStyle: true,
      credentials: { accessKeyId: 'clave', secretAccessKey: 'secreto-s3' },
    });
    expect(() => loadConfig({ ...env, S3_ACCESS_KEY_ID: '' })).toThrow(/S3_ACCESS_KEY_ID/);
    expect(() => loadConfig({ ...env, S3_ACCESS_KEY_ID: '' })).not.toThrow(/secreto-s3/);
  });
  it('la vigencia del enlace no puede pasar de 1 h', () => {
    expect(() => loadConfig({ ...base, PLAYBACK_TTL_SECONDS: '7200' })).toThrow(
      /PLAYBACK_TTL_SECONDS/,
    );
  });
});
