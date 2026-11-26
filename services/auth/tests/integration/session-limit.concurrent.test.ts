import { sessionKey, sessionsKey } from '@eis/shared';
import { decodeJwt } from 'jose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './helpers/harness.js';

// SC-004 / FR-010: nunca más de 2 sesiones activas, ni con inicios de sesión simultáneos.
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

async function activeCount(uid: string) {
  const members = await h.redis.zrange(sessionsKey(uid), 0, -1);
  const alive = await Promise.all(members.map((sid) => h.redis.exists(sessionKey(uid, sid))));
  return { members: members.length, alive: alive.filter((x) => x === 1).length };
}

describe('inicios de sesión simultáneos compiten por el límite', () => {
  it('12 logins HTTP en paralelo dejan exactamente 2 sesiones activas', async () => {
    await request(h.app)
      .post('/register')
      .send({ name: 'Ana', ...creds })
      .expect(201);
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        request(h.app).post('/login').set('User-Agent', `Dispositivo-${i}`).send(creds),
      ),
    );
    expect(results.map((r) => r.status)).toEqual(Array(12).fill(200));
    const uid = results[0]!.body.user.id as string;

    expect(await activeCount(uid)).toEqual({ members: 2, alive: 2 });

    // De 12 sesiones creadas, 10 fueron expulsadas y cada una se informó exactamente una vez.
    const reported = results
      .flatMap((r) => r.body.evictedSessions as Array<{ id: string }>)
      .map((e) => e.id);
    expect(reported).toHaveLength(10);
    expect(new Set(reported).size).toBe(10);

    // Solo 2 de los 12 tokens de acceso siguen siendo válidos.
    const statuses = await Promise.all(
      results.map((r) =>
        request(h.app)
          .get('/me')
          .set('Authorization', `Bearer ${r.body.accessToken}`)
          .then((x) => x.status),
      ),
    );
    expect(statuses.filter((s) => s === 200)).toHaveLength(2);
    expect(statuses.filter((s) => s === 401)).toHaveLength(10);

    // El historial coincide con Redis: 2 abiertas, 10 cerradas por límite (incluso las que se
    // expulsaron antes de terminar de registrarse).
    const open = await h.db.write.session.findMany({ where: { userId: uid, endedAt: null } });
    const closed = await h.db.write.session.findMany({
      where: { userId: uid, endReason: 'limit_exceeded' },
    });
    expect(open).toHaveLength(2);
    expect(closed).toHaveLength(10);
    expect(await h.db.write.securityEvent.count({ where: { type: 'session_evicted' } })).toBe(10);
  }, 120_000);

  it('el script Lua es atómico: 60 creaciones simultáneas contra el almacén nunca superan 2', async () => {
    const store = h.container.deps.sessions;
    const uid = '11111111-1111-4111-8111-111111111111';
    let maxSeen = 0;
    const watcher = setInterval(() => {
      void activeCount(uid).then((c) => {
        maxSeen = Math.max(maxSeen, c.alive);
      });
    }, 1);
    const evicted = await Promise.all(
      Array.from({ length: 60 }, (_, i) =>
        store.create(
          {
            sid: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
            userId: uid,
            ip: '203.0.113.9',
            country: null,
            device: `d${i}`,
            createdAt: new Date(),
            refreshHash: `h${i}`,
            suspicious: false,
          },
          2,
        ),
      ),
    );
    clearInterval(watcher);
    expect(maxSeen).toBeLessThanOrEqual(2);
    expect(await activeCount(uid)).toEqual({ members: 2, alive: 2 });
    const evictedSids = evicted.flatMap((r) => r.evicted.map((e) => e.sid));
    expect(evictedSids).toHaveLength(58);
    expect(new Set(evictedSids).size).toBe(58);
  }, 60_000);

  it('una cuenta sin sesiones previas y otra cuenta no se afectan entre sí', async () => {
    await request(h.app)
      .post('/register')
      .send({ name: 'Ana', ...creds })
      .expect(201);
    await request(h.app)
      .post('/register')
      .send({ name: 'Bea', email: 'bea@unsch.edu.pe', password: creds.password })
      .expect(201);
    const [a1, a2, a3, b1] = await Promise.all([
      request(h.app).post('/login').send(creds),
      request(h.app).post('/login').send(creds),
      request(h.app).post('/login').send(creds),
      request(h.app).post('/login').send({ email: 'bea@unsch.edu.pe', password: creds.password }),
    ]);
    const uidA = a1.body.user.id as string;
    const uidB = b1.body.user.id as string;
    expect((await activeCount(uidA)).alive).toBe(2);
    expect((await activeCount(uidB)).alive).toBe(1);
    expect(decodeJwt(b1.body.accessToken).sub).toBe(uidB);
    expect([a1, a2, a3].every((r) => r.status === 200)).toBe(true);
  }, 60_000);
});
