import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { directorSession, loginAs, registerAccount } from './helpers/accounts.js';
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

const get = (token: string | undefined, query = '') => {
  const r = request(h.app).get(`/security-events${query}`);
  return token ? r.set('Authorization', `Bearer ${token}`) : r;
};

describe('GET /security-events', () => {
  it('200: filtros combinados por usuario, tipo y fechas, y paginación por cursor', async () => {
    const dir = await directorSession(h);
    const ana = await registerAccount(h, 'ana@unsch.edu.pe');
    await loginAs(h, 'ana@unsch.edu.pe');
    await loginAs(h, 'ana@unsch.edu.pe');
    await request(h.app)
      .post('/login')
      .send({ email: 'ana@unsch.edu.pe', password: 'mala-clave-123' });

    const logins = await get(dir.token, `?userId=${ana}&type=login_ok`).expect(200);
    expect(logins.body.items).toHaveLength(2);
    expect(
      logins.body.items.every(
        (e: { type: string; userId: string }) => e.type === 'login_ok' && e.userId === ana,
      ),
    ).toBe(true);
    expect(logins.body.items[0]).toEqual(
      expect.objectContaining({
        id: expect.any(String),
        ip: '203.0.113.9',
        requestId: expect.any(String),
        createdAt: expect.any(String),
      }),
    );

    const failed = await get(dir.token, `?userId=${ana}&type=login_failed`).expect(200);
    expect(failed.body.items).toHaveLength(1);

    const future = encodeURIComponent(new Date(Date.now() + 3_600_000).toISOString());
    const none = await get(dir.token, `?userId=${ana}&from=${future}`).expect(200);
    expect(none.body.items).toHaveLength(0);

    const p1 = await get(dir.token, `?userId=${ana}&limit=2`).expect(200);
    expect(p1.body.items).toHaveLength(2);
    expect(p1.body.nextCursor).toEqual(expect.any(String));
    const p2 = await get(dir.token, `?userId=${ana}&limit=2&cursor=${p1.body.nextCursor}`).expect(
      200,
    );
    const ids = [...p1.body.items, ...p2.body.items].map((e: { id: string }) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    const times = [...p1.body.items, ...p2.body.items].map(
      (e: { createdAt: string }) => e.createdAt,
    );
    expect([...times].sort().reverse()).toEqual(times);
  });

  it('no expone contraseñas ni tokens en los eventos', async () => {
    const dir = await directorSession(h);
    await registerAccount(h, 'ana@unsch.edu.pe');
    const res = await get(dir.token, '?limit=100').expect(200);
    const text = JSON.stringify(res.body);
    expect(text).not.toMatch(/una-clave-larga-1|passwordHash|"token"/);
  });

  it('400: filtros inválidos', async () => {
    const dir = await directorSession(h);
    for (const q of [
      '?userId=abc',
      '?type=inventado',
      '?from=ayer',
      '?limit=0',
      '?limit=101',
      '?cursor=%25%25',
      '?from=2026-02-01T00:00:00Z&to=2026-01-01T00:00:00Z',
    ]) {
      const res = await get(dir.token, q);
      expect(res.status, q).toBe(400);
    }
  });

  it('401 sin token y 403 para estudiante y docente', async () => {
    await get(undefined).expect(401);
    const id = await registerAccount(h, 'ana@unsch.edu.pe');
    const student = await loginAs(h, 'ana@unsch.edu.pe');
    await get(student).expect(403);
    await h.db.write.user.update({ where: { id }, data: { role: 'teacher' } });
    await get(await loginAs(h, 'ana@unsch.edu.pe')).expect(403);
  });
});
