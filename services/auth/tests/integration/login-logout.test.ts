import { sessionKey } from '@eis/shared';
import { createLocalJWKSet, decodeJwt, jwtVerify } from 'jose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './helpers/harness.js';

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h.stop();
});
beforeEach(async () => {
  await h.reset();
});

const creds = { email: 'ana@unsch.edu.pe', password: 'una-clave-larga-1' };

async function mailToken() {
  const entries = await h.redis.xrange('notifications:email', '-', '+');
  const f = entries[entries.length - 1]![1];
  const link = f[f.indexOf('link') + 1]!;
  return new URL(link).searchParams.get('token')!;
}
async function registerAccount(verify = false) {
  await request(h.app)
    .post('/register')
    .send({ name: 'Ana', ...creds })
    .expect(201);
  if (verify)
    await request(h.app)
      .post('/verify-email')
      .send({ token: await mailToken() })
      .expect(204);
}
const cookieOf = (res: request.Response) =>
  (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('refresh_token='))!;
const refreshValue = (setCookie: string) =>
  decodeURIComponent(setCookie.split(';')[0]!.split('=')[1]!);
const asCookie = (value: string) => `refresh_token=${encodeURIComponent(value)}`;

describe('POST /login', () => {
  it('200: devuelve token de acceso RS256, la cuenta y la cookie de refresh segura', async () => {
    await registerAccount(true);
    const res = await request(h.app)
      .post('/login')
      .set('User-Agent', 'IntegrationTest/1.0')
      .send(creds);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ tokenType: 'Bearer', expiresIn: 900, evictedSessions: [] });
    expect(res.body.user).toMatchObject({
      email: creds.email,
      role: 'student',
      emailVerified: true,
    });
    const claims = decodeJwt(res.body.accessToken);
    expect(claims).toMatchObject({
      iss: 'eis-unsch-auth',
      aud: 'eis-unsch',
      role: 'student',
      ev: true,
    });
    const c = cookieOf(res);
    expect(c).toMatch(/HttpOnly/i);
    expect(c).toMatch(/Secure/i);
    expect(c).toMatch(/SameSite=Strict/i);
    expect(c).toMatch(/Path=\/api\/auth/);
    expect(c).toMatch(/Max-Age=604800/);
  });

  it('el token verifica contra el JWKS publicado', async () => {
    await registerAccount(true);
    const login = await request(h.app).post('/login').send(creds);
    const jwks = await request(h.app).get('/.well-known/jwks.json');
    const { payload } = await jwtVerify(login.body.accessToken, createLocalJWKSet(jwks.body));
    expect(payload.sub).toBe(login.body.user.id);
  });

  it('claim ev=false hasta verificar el correo', async () => {
    await registerAccount(false);
    const res = await request(h.app).post('/login').send(creds).expect(200);
    expect(decodeJwt(res.body.accessToken)['ev']).toBe(false);
    expect(res.body.user.emailVerified).toBe(false);
  });

  it('registra la sesión en el historial con dispositivo e IP y el evento login_ok', async () => {
    await registerAccount();
    const res = await request(h.app)
      .post('/login')
      .set('User-Agent', 'IntegrationTest/1.0')
      .send(creds);
    const sid = decodeJwt(res.body.accessToken)['sid'] as string;
    const row = await h.db.write.session.findUniqueOrThrow({ where: { id: sid } });
    expect(row).toMatchObject({
      device: 'IntegrationTest/1.0',
      endedAt: null,
      userId: res.body.user.id,
    });
    expect(row.ip).toBeTruthy();
    expect(await h.db.write.securityEvent.count({ where: { type: 'login_ok' } })).toBe(1);
  });

  it('401: contraseña incorrecta y correo inexistente dan el mismo mensaje genérico', async () => {
    await registerAccount();
    const wrong = await request(h.app)
      .post('/login')
      .send({ ...creds, password: 'otra-clave-larga' });
    const unknown = await request(h.app)
      .post('/login')
      .send({ ...creds, email: 'nadie@x.pe' });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.error).toEqual(unknown.body.error);
    expect(wrong.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(wrong.headers['set-cookie']).toBeUndefined();
    expect(await h.db.write.securityEvent.count({ where: { type: 'login_failed' } })).toBe(2);
  });

  it('400: cuerpo inválido', async () => {
    await request(h.app).post('/login').send({}).expect(400);
    await request(h.app).post('/login').send({ email: 'no-es-correo', password: 'x' }).expect(400);
    await request(h.app)
      .post('/login')
      .send({ ...creds, deviceName: 'a'.repeat(81) })
      .expect(400);
  });
});

describe('GET /me', () => {
  it('200 con token válido, 401 sin token o con token inválido', async () => {
    await registerAccount(true);
    const { body } = await request(h.app).post('/login').send(creds);
    const ok = await request(h.app).get('/me').set('Authorization', `Bearer ${body.accessToken}`);
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ email: creds.email, role: 'student', emailVerified: true });
    expect(JSON.stringify(ok.body)).not.toMatch(/hash|password/i);
    await request(h.app).get('/me').expect(401);
    await request(h.app).get('/me').set('Authorization', 'Bearer abc.def.ghi').expect(401);
  });
});

describe('POST /refresh', () => {
  it('200: rota el refresh y emite un nuevo token de acceso', async () => {
    await registerAccount(true);
    const login = await request(h.app).post('/login').send(creds);
    const first = refreshValue(cookieOf(login));
    const res = await request(h.app).post('/refresh').set('Cookie', asCookie(first));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ tokenType: 'Bearer', expiresIn: 900 });
    expect(res.body.accessToken).toBeTruthy();
    const second = refreshValue(cookieOf(res));
    expect(second).not.toBe(first);
    expect(cookieOf(res)).toMatch(/HttpOnly/i);
  });

  it('401 TOKEN_REUSED al reutilizar un refresh rotado, y la sesión queda cerrada', async () => {
    await registerAccount(true);
    const login = await request(h.app).post('/login').send(creds);
    const first = refreshValue(cookieOf(login));
    const rotated = await request(h.app).post('/refresh').set('Cookie', asCookie(first));
    const sidForReuse = decodeJwt(login.body.accessToken)['sid'] as string;
    const uidForReuse = login.body.user.id as string;
    await h.redis.hset(
      sessionKey(uidForReuse, sidForReuse),
      'rotatedAt',
      String(Date.now() - 60_000),
    ); // fuera de la gracia
    const reuse = await request(h.app).post('/refresh').set('Cookie', asCookie(first));
    expect(reuse.status).toBe(401);
    expect(reuse.body.error.code).toBe('TOKEN_REUSED');
    const after = await request(h.app)
      .post('/refresh')
      .set('Cookie', asCookie(refreshValue(cookieOf(rotated))));
    expect(after.status).toBe(401);
    expect(after.body.error.code).toBe('SESSION_CLOSED');
    await request(h.app)
      .get('/me')
      .set('Authorization', `Bearer ${login.body.accessToken}`)
      .expect(401);
    const sid = decodeJwt(login.body.accessToken)['sid'] as string;
    expect((await h.db.write.session.findUniqueOrThrow({ where: { id: sid } })).endReason).toBe(
      'token_reuse',
    );
    expect(await h.db.write.securityEvent.count({ where: { type: 'token_reuse' } })).toBe(1);
  });

  it('refleja ev=true tras verificar el correo', async () => {
    await registerAccount(false);
    const login = await request(h.app).post('/login').send(creds);
    await request(h.app)
      .post('/verify-email')
      .send({ token: await mailToken() })
      .expect(204);
    const res = await request(h.app)
      .post('/refresh')
      .set('Cookie', asCookie(refreshValue(cookieOf(login))))
      .expect(200);
    expect(decodeJwt(res.body.accessToken)['ev']).toBe(true);
  });

  it('401 sin cookie o con una cookie mal formada', async () => {
    await request(h.app).post('/refresh').expect(401);
    await request(h.app).post('/refresh').set('Cookie', 'refresh_token=basura').expect(401);
  });
});

describe('POST /logout', () => {
  it('204: cierra la sesión, borra la cookie, cierra el historial y audita', async () => {
    await registerAccount(true);
    const login = await request(h.app).post('/login').send(creds);
    const res = await request(h.app)
      .post('/logout')
      .set('Authorization', `Bearer ${login.body.accessToken}`);
    expect(res.status).toBe(204);
    expect(cookieOf(res)).toMatch(/refresh_token=;|Expires=Thu, 01 Jan 1970/);
    const sid = decodeJwt(login.body.accessToken)['sid'] as string;
    const row = await h.db.write.session.findUniqueOrThrow({ where: { id: sid } });
    expect(row.endReason).toBe('logout');
    expect(row.endedAt).not.toBeNull();
    expect(await h.db.write.securityEvent.count({ where: { type: 'logout' } })).toBe(1);
  });

  it('401 sin token', async () => {
    await request(h.app).post('/logout').expect(401);
  });
});

describe('GET /.well-known/jwks.json', () => {
  it('200 con caché pública y solo claves públicas RS256', async () => {
    const res = await request(h.app).get('/.well-known/jwks.json');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toMatch(/public/);
    expect(res.body.keys).toHaveLength(1);
    expect(res.body.keys[0]).toMatchObject({ kty: 'RSA', alg: 'RS256', use: 'sig' });
    expect(res.body.keys[0].kid).toBeTruthy();
    expect(res.body.keys[0].d).toBeUndefined();
  });
});

describe('historial de sesiones (repositorio)', () => {
  it('lista las sesiones de la más reciente a la más antigua con paginación', async () => {
    await registerAccount();
    for (let i = 0; i < 3; i++) await request(h.app).post('/login').send(creds).expect(200);
    const user = await h.db.write.user.findFirstOrThrow();
    const repo = h.container.deps.sessionHistory;
    const p1 = await repo.listByUser(user.id, { limit: 2 });
    expect(p1.items).toHaveLength(2);
    expect(p1.nextCursor).toBeTruthy();
    const p2 = await repo.listByUser(user.id, { limit: 2, cursor: p1.nextCursor! });
    expect(p2.items).toHaveLength(1);
    expect(p2.nextCursor).toBeNull();
    expect(p1.items[0]!.createdAt.getTime()).toBeGreaterThanOrEqual(
      p1.items[1]!.createdAt.getTime(),
    );
  });
});
