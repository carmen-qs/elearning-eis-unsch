import { sessionKey, sessionsKey } from '@eis/shared';
import { decodeJwt } from 'jose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './helpers/harness.js';

// research R-02: refresh 7 días deslizantes con tope absoluto de 30 días + ventana de gracia de 10 s.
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
const DAY = 86_400;

async function loggedIn() {
  await request(h.app)
    .post('/register')
    .send({ name: 'Ana', ...creds })
    .expect(201);
  const res = await request(h.app).post('/login').send(creds).expect(200);
  const cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) =>
    c.startsWith('refresh_token='),
  )!;
  const refreshValue = decodeURIComponent(cookie.split(';')[0]!.split('=')[1]!);
  const claims = decodeJwt(res.body.accessToken);
  return {
    uid: claims.sub!,
    sid: claims['sid'] as string,
    refreshValue,
    accessToken: res.body.accessToken as string,
  };
}
const asCookie = (v: string) => `refresh_token=${encodeURIComponent(v)}`;
const refreshCookieOf = (res: request.Response) => {
  const c = (res.headers['set-cookie'] as unknown as string[] | undefined)?.find((x) =>
    x.startsWith('refresh_token='),
  );
  return c ? decodeURIComponent(c.split(';')[0]!.split('=')[1]!) : undefined;
};

describe('vigencia de la sesión en Redis', () => {
  it('al iniciar sesión la clave de sesión vence en 7 días', async () => {
    const { uid, sid } = await loggedIn();
    const ttl = await h.redis.ttl(sessionKey(uid, sid));
    expect(ttl).toBeGreaterThan(7 * DAY - 10);
    expect(ttl).toBeLessThanOrEqual(7 * DAY);
  });

  it('cada refresh desliza el vencimiento de vuelta a 7 días', async () => {
    const { uid, sid, refreshValue } = await loggedIn();
    await h.redis.expire(sessionKey(uid, sid), 1000);
    await request(h.app).post('/refresh').set('Cookie', asCookie(refreshValue)).expect(200);
    expect(await h.redis.ttl(sessionKey(uid, sid))).toBeGreaterThan(7 * DAY - 10);
  });

  it('cerca del tope de 30 días el vencimiento se acorta al tiempo que falta', async () => {
    const { uid, sid, refreshValue } = await loggedIn();
    await h.redis.hset(
      sessionKey(uid, sid),
      'createdAt',
      String(Date.now() - (30 * DAY - 3600) * 1000),
    );
    await request(h.app).post('/refresh').set('Cookie', asCookie(refreshValue)).expect(200);
    const ttl = await h.redis.ttl(sessionKey(uid, sid));
    expect(ttl).toBeGreaterThan(3500);
    expect(ttl).toBeLessThanOrEqual(3600);
  });

  it('superado el tope absoluto de 30 días el refresh falla y la sesión se elimina', async () => {
    const { uid, sid, refreshValue, accessToken } = await loggedIn();
    await h.redis.hset(sessionKey(uid, sid), 'createdAt', String(Date.now() - 31 * DAY * 1000));
    const res = await request(h.app).post('/refresh').set('Cookie', asCookie(refreshValue));
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('SESSION_CLOSED');
    expect(await h.redis.exists(sessionKey(uid, sid))).toBe(0);
    expect(await h.redis.zscore(sessionsKey(uid), sid)).toBeNull();
    await request(h.app).get('/me').set('Authorization', `Bearer ${accessToken}`).expect(401);
  });
});

describe('rotación concurrente (varias pestañas)', () => {
  it('dos refresh simultáneos con la misma cookie no cierran la sesión', async () => {
    const { uid, sid, refreshValue } = await loggedIn();
    const [a, b] = await Promise.all([
      request(h.app).post('/refresh').set('Cookie', asCookie(refreshValue)),
      request(h.app).post('/refresh').set('Cookie', asCookie(refreshValue)),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
    const cookies = [refreshCookieOf(a), refreshCookieOf(b)].filter(Boolean);
    expect(cookies).toHaveLength(1); // solo una respuesta rota la cookie
    expect(await h.redis.exists(sessionKey(uid, sid))).toBe(1);
    await request(h.app).post('/refresh').set('Cookie', asCookie(cookies[0]!)).expect(200);
    expect(await h.db.write.securityEvent.count({ where: { type: 'token_reuse' } })).toBe(0);
  });

  it('pasada la ventana de gracia, reutilizar el token anterior cierra la sesión (robo)', async () => {
    const { uid, sid, refreshValue } = await loggedIn();
    await request(h.app).post('/refresh').set('Cookie', asCookie(refreshValue)).expect(200);
    await h.redis.hset(sessionKey(uid, sid), 'rotatedAt', String(Date.now() - 60_000));
    const res = await request(h.app).post('/refresh').set('Cookie', asCookie(refreshValue));
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('TOKEN_REUSED');
    expect(await h.redis.exists(sessionKey(uid, sid))).toBe(0);
    expect(await h.db.write.securityEvent.count({ where: { type: 'token_reuse' } })).toBe(1);
  });
});
