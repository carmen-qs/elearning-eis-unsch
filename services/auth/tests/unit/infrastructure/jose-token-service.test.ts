import { generateKeyPairSync } from 'node:crypto';
import { createLocalJWKSet, decodeProtectedHeader, jwtVerify } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { JoseTokenService } from '../../../src/infrastructure/security/jose-token-service.js';

let svc: JoseTokenService;
beforeAll(async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  svc = await JoseTokenService.create({ privateKey, publicKey, keyId: 'kid-test' });
});

const claims = {
  sub: '11111111-1111-4111-8111-111111111111',
  sid: '22222222-2222-4222-8222-222222222222',
  role: 'director' as const,
  ev: true,
  name: 'Ana Pérez',
};

describe('JoseTokenService', () => {
  it('firma RS256 con el kid configurado', async () => {
    const { token } = await svc.signAccess(claims);
    expect(decodeProtectedHeader(token)).toMatchObject({ alg: 'RS256', kid: 'kid-test' });
  });

  it('incluye los claims de contracts/token-claims.md y vence en 15 min', async () => {
    const { token, expiresIn } = await svc.signAccess(claims);
    expect(expiresIn).toBe(900);
    const { payload } = await jwtVerify(token, createLocalJWKSet(await svc.jwks()));
    expect(payload).toMatchObject({
      iss: 'eis-unsch-auth',
      aud: 'eis-unsch',
      sub: claims.sub,
      sid: claims.sid,
      role: 'director',
      ev: true,
      name: 'Ana Pérez',
    });
    expect(payload.exp! - payload.iat!).toBe(900);
  });

  it('el JWKS solo expone la parte pública de la clave', async () => {
    const { keys } = await svc.jwks();
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatchObject({ kty: 'RSA', kid: 'kid-test', alg: 'RS256', use: 'sig' });
    expect(keys[0]).toHaveProperty('n');
    expect(keys[0]).toHaveProperty('e');
    for (const priv of ['d', 'p', 'q', 'dp', 'dq', 'qi']) expect(keys[0]).not.toHaveProperty(priv);
  });

  it('un token firmado por otra clave no verifica contra este JWKS', async () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    const other = await JoseTokenService.create({ privateKey, publicKey, keyId: 'kid-test' });
    const { token } = await other.signAccess(claims);
    await expect(jwtVerify(token, createLocalJWKSet(await svc.jwks()))).rejects.toThrow();
  });

  it('rechaza claves PEM inválidas', async () => {
    await expect(
      JoseTokenService.create({ privateKey: 'no', publicKey: 'no', keyId: 'x' }),
    ).rejects.toThrow();
  });

  it('rotación: publica la clave anterior en el JWKS y los tokens viejos siguen verificándose', async () => {
    const mk = () =>
      generateKeyPairSync('rsa', {
        modulusLength: 2048,
        privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
        publicKeyEncoding: { type: 'spki', format: 'pem' },
      });
    const old = mk();
    const fresh = mk();
    const oldSvc = await JoseTokenService.create({ ...old, keyId: 'kid-viejo' });
    const rotated = await JoseTokenService.create({
      ...fresh,
      keyId: 'kid-nuevo',
      previous: { publicKey: old.publicKey, keyId: 'kid-viejo' },
    });
    const jwks = await rotated.jwks();
    expect(jwks.keys.map((k) => k.kid)).toEqual(['kid-nuevo', 'kid-viejo']);
    expect(jwks.keys.every((k) => !('d' in k))).toBe(true); // solo claves públicas

    const { token: oldToken } = await oldSvc.signAccess(claims);
    await expect(jwtVerify(oldToken, createLocalJWKSet(jwks))).resolves.toBeDefined();
    const { token: newToken } = await rotated.signAccess(claims);
    expect(decodeProtectedHeader(newToken).kid).toBe('kid-nuevo');
    await expect(jwtVerify(newToken, createLocalJWKSet(jwks))).resolves.toBeDefined();
  });
});
