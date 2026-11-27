import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, type JWK } from 'jose';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { AppError } from '../src/app-error.js';
import {
  createAuthGuard,
  evictedKey,
  requireVerifiedEmail,
  sessionKey,
  sessionsKey,
} from '../src/auth-guard.js';

const ISS = 'eis-unsch-auth';
const AUD = 'eis-unsch';
const sub = '11111111-1111-4111-8111-111111111111';
const sid = '22222222-2222-4222-8222-222222222222';

let privateKey: CryptoKey;
let otherPrivateKey: CryptoKey;
let keys: ReturnType<typeof createLocalJWKSet>;

beforeAll(async () => {
  const pair = await generateKeyPair('RS256');
  const other = await generateKeyPair('RS256');
  privateKey = pair.privateKey as CryptoKey;
  otherPrivateKey = other.privateKey as CryptoKey;
  const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  keys = createLocalJWKSet({ keys: [jwk] });
});

async function sign(
  opts: {
    key?: CryptoKey;
    iss?: string;
    aud?: string;
    exp?: string | number;
    ev?: boolean;
    role?: string;
    name?: unknown;
  } = {},
) {
  return new SignJWT({
    sid,
    role: opts.role ?? 'student',
    ev: opts.ev ?? true,
    ...(opts.name === undefined ? {} : { name: opts.name }),
  })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setSubject(sub)
    .setIssuer(opts.iss ?? ISS)
    .setAudience(opts.aud ?? AUD)
    .setIssuedAt()
    .setExpirationTime(opts.exp ?? '15m')
    .sign(opts.key ?? privateKey);
}

function run(
  guard: ReturnType<typeof createAuthGuard>,
  opts: { authorization?: string; path?: string } = {},
) {
  const headers: Record<string, string> = {};
  const res = {
    locals: {} as Record<string, unknown>,
    headers,
    setHeader: (k: string, v: string) => {
      headers[k.toLowerCase()] = v;
    },
  };
  const req = {
    headers: opts.authorization ? { authorization: opts.authorization } : {},
    path: opts.path ?? '/me',
  };
  return new Promise<{ error: unknown; res: typeof res }>((resolve) => {
    void guard(req as never, res as never, ((error?: unknown) => resolve({ error, res })) as never);
  });
}

const redisWith = (exists: () => Promise<number>) => ({ exists: vi.fn(exists) });

describe('claves de sesión en Redis', () => {
  it('usan el uid como hash tag y coinciden con el contrato', () => {
    expect(sessionKey(sub, sid)).toBe(`auth:session:{${sub}}:${sid}`);
    expect(sessionsKey(sub)).toBe(`auth:sessions:{${sub}}`);
  });
});

describe('auth-guard', () => {
  it('sin cabecera Authorization responde 401 UNAUTHORIZED', async () => {
    const guard = createAuthGuard({ keys, redis: redisWith(async () => 1) });
    const { error } = await run(guard);
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ statusCode: 401, code: 'UNAUTHORIZED' });
  });

  it('acepta el esquema Bearer sin distinguir mayúsculas (RFC 7235)', async () => {
    const guard = createAuthGuard({ keys, redis: redisWith(async () => 1) });
    for (const scheme of ['bearer', 'BEARER', 'BeArEr']) {
      const { error } = await run(guard, { authorization: `${scheme} ${await sign()}` });
      expect(error, scheme).toBeUndefined();
    }
  });

  it('un Bearer sin token o con espacios de más responde 401', async () => {
    const guard = createAuthGuard({ keys, redis: redisWith(async () => 1) });
    for (const authorization of ['Bearer', 'Bearer ', 'Bearerx abc']) {
      const { error } = await run(guard, { authorization });
      expect(error, authorization).toMatchObject({ statusCode: 401 });
    }
  });

  it('con un esquema distinto de Bearer responde 401', async () => {
    const guard = createAuthGuard({ keys, redis: redisWith(async () => 1) });
    const { error } = await run(guard, { authorization: 'Basic abc' });
    expect(error).toMatchObject({ statusCode: 401, code: 'UNAUTHORIZED' });
  });

  it('firma inválida (otra clave) responde 401 TOKEN_INVALID', async () => {
    const guard = createAuthGuard({ keys, redis: redisWith(async () => 1) });
    const { error } = await run(guard, {
      authorization: `Bearer ${await sign({ key: otherPrivateKey })}`,
    });
    expect(error).toMatchObject({ statusCode: 401, code: 'TOKEN_INVALID' });
  });

  it('basura como token responde 401 TOKEN_INVALID', async () => {
    const guard = createAuthGuard({ keys, redis: redisWith(async () => 1) });
    const { error } = await run(guard, { authorization: 'Bearer no.es.jwt' });
    expect(error).toMatchObject({ statusCode: 401, code: 'TOKEN_INVALID' });
  });

  it('token vencido responde 401 TOKEN_EXPIRED', async () => {
    const guard = createAuthGuard({ keys, redis: redisWith(async () => 1) });
    const token = await sign({ exp: Math.floor(Date.now() / 1000) - 60 });
    const { error } = await run(guard, { authorization: `Bearer ${token}` });
    expect(error).toMatchObject({ statusCode: 401, code: 'TOKEN_EXPIRED' });
  });

  it('emisor o audiencia incorrectos responden 401', async () => {
    const guard = createAuthGuard({ keys, redis: redisWith(async () => 1) });
    for (const t of [await sign({ iss: 'otro' }), await sign({ aud: 'otro' })]) {
      const { error } = await run(guard, { authorization: `Bearer ${t}` });
      expect(error).toMatchObject({ statusCode: 401, code: 'TOKEN_INVALID' });
    }
  });

  it('con firma válida y sesión viva deja pasar y expone sub, sid, role y ev', async () => {
    const redis = redisWith(async () => 1);
    const guard = createAuthGuard({ keys, redis });
    const { error, res } = await run(guard, {
      authorization: `Bearer ${await sign({ role: 'teacher', ev: false })}`,
    });
    expect(error).toBeUndefined();
    expect(res.locals['auth']).toEqual({ sub, sid, role: 'teacher', ev: false });
    expect(redis.exists).toHaveBeenCalledWith(sessionKey(sub, sid));
  });

  it('si la sesión ya no existe en Redis responde 401 SESSION_CLOSED', async () => {
    const guard = createAuthGuard({ keys, redis: redisWith(async () => 0) });
    const { error } = await run(guard, { authorization: `Bearer ${await sign()}` });
    expect(error).toMatchObject({ statusCode: 401, code: 'SESSION_CLOSED' });
  });

  it('ADR-013: si Redis falla responde 503 con Retry-After (falla cerrada)', async () => {
    const guard = createAuthGuard({
      keys,
      redis: redisWith(async () => Promise.reject(new Error('ECONNREFUSED'))),
    });
    const { error, res } = await run(guard, { authorization: `Bearer ${await sign()}` });
    expect(error).toMatchObject({ statusCode: 503, code: 'SERVICE_UNAVAILABLE' });
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    expect(res.locals['auth']).toBeUndefined();
  });

  it('ADR-013: si Redis no responde a tiempo responde 503 en vez de colgarse', async () => {
    const guard = createAuthGuard({
      keys,
      redis: redisWith(() => new Promise(() => undefined)),
      redisTimeoutMs: 50,
    });
    const { error } = await run(guard, { authorization: `Bearer ${await sign()}` });
    expect(error).toMatchObject({ statusCode: 503, code: 'SERVICE_UNAVAILABLE' });
  });

  it('rutas públicas exentas: /health pasa sin token y sin consultar Redis', async () => {
    const redis = redisWith(async () => 1);
    const guard = createAuthGuard({ keys, redis });
    const { error } = await run(guard, { path: '/health' });
    expect(error).toBeUndefined();
    expect(redis.exists).not.toHaveBeenCalled();
  });

  it('acepta una función skip propia para otras rutas públicas', async () => {
    const guard = createAuthGuard({
      keys,
      redis: redisWith(async () => 1),
      skip: (req) => req.path.startsWith('/publico'),
    });
    expect((await run(guard, { path: '/publico/x' })).error).toBeUndefined();
    expect((await run(guard, { path: '/privado' })).error).toMatchObject({ statusCode: 401 });
  });
});

describe('auth-guard: claim name (docente y autor de reseñas)', () => {
  it('expone el nombre cuando el token lo trae', async () => {
    const guard = createAuthGuard({ keys, redis: redisWith(async () => 1) });
    const { error, res } = await run(guard, {
      authorization: `Bearer ${await sign({ name: 'Ana Quispe' })}`,
    });
    expect(error).toBeUndefined();
    expect(res.locals['auth']).toEqual({ sub, sid, role: 'student', ev: true, name: 'Ana Quispe' });
  });

  it('un token emitido antes del claim (sin name) pasa y name queda indefinido', async () => {
    const guard = createAuthGuard({ keys, redis: redisWith(async () => 1) });
    const { error, res } = await run(guard, { authorization: `Bearer ${await sign()}` });
    expect(error).toBeUndefined();
    expect((res.locals['auth'] as { name?: string }).name).toBeUndefined();
  });

  it('un name que no es cadena responde 401 TOKEN_INVALID', async () => {
    const guard = createAuthGuard({ keys, redis: redisWith(async () => 1) });
    for (const name of [42, { x: 1 }, null, true]) {
      const { error } = await run(guard, { authorization: `Bearer ${await sign({ name })}` });
      expect(error, JSON.stringify(name)).toMatchObject({ statusCode: 401, code: 'TOKEN_INVALID' });
    }
  });
});

describe('auth-guard: sesión expulsada por el límite de 2 (US3)', () => {
  it('la marca de expulsión usa el mismo hash tag que la sesión', () => {
    expect(evictedKey(sub, sid)).toBe(`auth:evicted:{${sub}}:${sid}`);
  });

  it('sin sesión pero con marca de expulsión responde 401 SESSION_EVICTED', async () => {
    const redis = { exists: vi.fn(async (k: string) => (k === evictedKey(sub, sid) ? 1 : 0)) };
    const guard = createAuthGuard({ keys, redis });
    const { error } = await run(guard, { authorization: `Bearer ${await sign()}` });
    expect(error).toMatchObject({ statusCode: 401, code: 'SESSION_EVICTED' });
    expect(String((error as Error).message)).toMatch(/otro dispositivo/);
  });

  it('sin sesión ni marca sigue siendo SESSION_CLOSED', async () => {
    const guard = createAuthGuard({ keys, redis: { exists: vi.fn(async () => 0) } });
    const { error } = await run(guard, { authorization: `Bearer ${await sign()}` });
    expect(error).toMatchObject({ statusCode: 401, code: 'SESSION_CLOSED' });
  });

  it('con la sesión viva no consulta la marca', async () => {
    const redis = { exists: vi.fn(async () => 1) };
    const guard = createAuthGuard({ keys, redis });
    await run(guard, { authorization: `Bearer ${await sign()}` });
    expect(redis.exists).toHaveBeenCalledTimes(1);
  });

  it('si Redis falla al consultar la marca, responde 503 (falla cerrada)', async () => {
    let calls = 0;
    const redis = {
      exists: vi.fn(async () => (++calls === 1 ? 0 : Promise.reject(new Error('caído')))),
    };
    const guard = createAuthGuard({ keys, redis });
    const { error } = await run(guard, { authorization: `Bearer ${await sign()}` });
    expect(error).toMatchObject({ statusCode: 503, code: 'SERVICE_UNAVAILABLE' });
  });
});

describe('requireVerifiedEmail (FR-006, SC-007)', () => {
  function check(auth: unknown) {
    const res = { locals: { auth } };
    return new Promise<unknown>((resolve) => {
      requireVerifiedEmail({} as never, res as never, ((e?: unknown) => resolve(e)) as never);
    });
  }

  it('rechaza con 403 EMAIL_NOT_VERIFIED si ev=false', async () => {
    expect(await check({ sub, sid, role: 'student', ev: false })).toMatchObject({
      statusCode: 403,
      code: 'EMAIL_NOT_VERIFIED',
    });
  });

  it('deja pasar si ev=true', async () => {
    expect(await check({ sub, sid, role: 'student', ev: true })).toBeUndefined();
  });

  it('sin contexto de autenticación responde 401', async () => {
    expect(await check(undefined)).toMatchObject({ statusCode: 401, code: 'UNAUTHORIZED' });
  });
});
