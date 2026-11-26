import { evictedKey } from '@eis/shared';
import { decodeJwt } from 'jose';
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
const cookieOf = (res: request.Response) =>
  (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('refresh_token='))!;
const asCookie = (res: request.Response) =>
  `refresh_token=${cookieOf(res).split(';')[0]!.split('=')[1]!}`;

async function threeLogins() {
  await request(h.app)
    .post('/register')
    .send({ name: 'Ana', ...creds })
    .expect(201);
  const first = await request(h.app)
    .post('/login')
    .set('User-Agent', 'Laptop')
    .send(creds)
    .expect(200);
  const second = await request(h.app)
    .post('/login')
    .set('User-Agent', 'Telefono')
    .send(creds)
    .expect(200);
  const third = await request(h.app)
    .post('/login')
    .set('User-Agent', 'Tablet')
    .send(creds)
    .expect(200);
  return { first, second, third };
}

describe('sesión expulsada por el límite de 2', () => {
  it('la tercera respuesta de /login informa cuál sesión se cerró (dispositivo y fecha)', async () => {
    const { first, second, third } = await threeLogins();
    expect(first.body.evictedSessions).toEqual([]);
    expect(second.body.evictedSessions).toEqual([]);
    expect(third.body.evictedSessions).toEqual([
      {
        id: decodeJwt(first.body.accessToken)['sid'],
        device: 'Laptop',
        createdAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
      },
    ]);
  });

  it('la sesión expulsada recibe 401 SESSION_EVICTED con mensaje en español; las otras siguen', async () => {
    const { first, second, third } = await threeLogins();
    const res = await request(h.app)
      .get('/me')
      .set('Authorization', `Bearer ${first.body.accessToken}`);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('SESSION_EVICTED');
    expect(res.body.error.message).toMatch(/otro dispositivo/);
    await request(h.app)
      .get('/me')
      .set('Authorization', `Bearer ${second.body.accessToken}`)
      .expect(200);
    await request(h.app)
      .get('/me')
      .set('Authorization', `Bearer ${third.body.accessToken}`)
      .expect(200);
  });

  it('también al renovar con la cookie de la sesión expulsada', async () => {
    const { first } = await threeLogins();
    const res = await request(h.app).post('/refresh').set('Cookie', asCookie(first));
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('SESSION_EVICTED');
  });

  it('cerrar sesión por logout sigue dando SESSION_CLOSED, no SESSION_EVICTED', async () => {
    const { second } = await threeLogins();
    await request(h.app)
      .post('/logout')
      .set('Authorization', `Bearer ${second.body.accessToken}`)
      .expect(204);
    const res = await request(h.app)
      .get('/me')
      .set('Authorization', `Bearer ${second.body.accessToken}`);
    expect(res.body.error.code).toBe('SESSION_CLOSED');
  });

  it('deja la marca auth:evicted con vencimiento de 1 día', async () => {
    const { first } = await threeLogins();
    const claims = decodeJwt(first.body.accessToken);
    const ttl = await h.redis.ttl(evictedKey(claims.sub!, claims['sid'] as string));
    expect(ttl).toBeGreaterThan(86_400 - 30);
    expect(ttl).toBeLessThanOrEqual(86_400);
  });

  it('cierra el historial con limit_exceeded y audita session_evicted', async () => {
    const { first } = await threeLogins();
    const row = await h.db.write.session.findUniqueOrThrow({
      where: { id: decodeJwt(first.body.accessToken)['sid'] as string },
    });
    expect(row.endReason).toBe('limit_exceeded');
    expect(row.endedAt).not.toBeNull();
    const events = await h.db.write.securityEvent.findMany({ where: { type: 'session_evicted' } });
    expect(events).toHaveLength(1);
    expect(events[0]!.metadata).toMatchObject({ evictedSessionId: row.id, device: 'Laptop' });
  });
});
