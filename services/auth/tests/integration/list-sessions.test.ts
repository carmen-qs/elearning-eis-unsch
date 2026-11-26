import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { directorSession, loginAs, PASSWORD, registerAccount } from './helpers/accounts.js';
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

const PE = '190.116.0.1';
const US = '8.8.8.8';
const list = (id: string, token?: string, query = '') => {
  const r = request(h.app).get(`/users/${id}/sessions${query}`);
  return token ? r.set('Authorization', `Bearer ${token}`) : r;
};

describe('GET /users/{userId}/sessions', () => {
  it('200: muestra dispositivo, IP, país, fechas y la marca de acceso sospechoso', async () => {
    const dir = await directorSession(h);
    const ana = await registerAccount(h, 'ana@unsch.edu.pe');
    await request(h.app)
      .post('/login')
      .set('X-Forwarded-For', `9.9.9.9, ${PE}`)
      .set('User-Agent', 'Mozilla/5.0 Laptop')
      .send({ email: 'ana@unsch.edu.pe', password: PASSWORD })
      .expect(200);
    const second = await request(h.app)
      .post('/login')
      .set('X-Forwarded-For', `9.9.9.9, ${US}`)
      .send({ email: 'ana@unsch.edu.pe', password: PASSWORD, deviceName: 'Teléfono' })
      .expect(200);
    expect(second.body.accessToken).toBeDefined(); // no se bloquea al usuario

    const res = await list(ana, dir.token).expect(200);
    expect(res.body.items).toHaveLength(2);
    expect(res.body.items[0]).toMatchObject({
      device: 'Teléfono',
      ip: US,
      country: 'US',
      suspicious: true,
      endedAt: null,
    });
    expect(res.body.items[1]).toMatchObject({
      device: 'Mozilla/5.0 Laptop',
      ip: PE,
      country: 'PE',
      suspicious: true,
    });
    expect(res.body.items[0].createdAt).toEqual(expect.any(String));
    expect(await h.db.write.securityEvent.count({ where: { type: 'session_suspicious' } })).toBe(1);
  });

  it('el mismo país no se marca; la paginación por cursor recorre todo sin repetir', async () => {
    const dir = await directorSession(h);
    const ana = await registerAccount(h, 'ana@unsch.edu.pe');
    for (let i = 0; i < 3; i++) await loginAs(h, 'ana@unsch.edu.pe', PE);
    const all = await list(ana, dir.token).expect(200);
    expect(all.body.items.some((s: { suspicious: boolean }) => s.suspicious)).toBe(false);
    const p1 = await list(ana, dir.token, '?limit=2').expect(200);
    const p2 = await list(ana, dir.token, `?limit=2&cursor=${p1.body.nextCursor}`).expect(200);
    const ids = [...p1.body.items, ...p2.body.items].map((s: { id: string }) => s.id);
    expect(ids).toHaveLength(3);
    expect(new Set(ids).size).toBe(3);
    expect(p2.body.nextCursor).toBeNull();
  });

  it('las sesiones cerradas por el límite aparecen con su motivo', async () => {
    const dir = await directorSession(h);
    const ana = await registerAccount(h, 'ana@unsch.edu.pe');
    for (let i = 0; i < 3; i++) await loginAs(h, 'ana@unsch.edu.pe', PE);
    const res = await list(ana, dir.token).expect(200);
    expect(
      res.body.items.filter((s: { endReason: string | null }) => s.endReason === 'limit_exceeded'),
    ).toHaveLength(1);
  });

  it('400 con uuid, limit o cursor inválidos', async () => {
    const dir = await directorSession(h);
    const ana = await registerAccount(h, 'ana@unsch.edu.pe');
    await list('no-uuid', dir.token).expect(400);
    await list(ana, dir.token, '?limit=0').expect(400);
    await list(ana, dir.token, '?limit=500').expect(400);
    await list(ana, dir.token, '?cursor=%25%25').expect(400);
  });

  it('401 sin token, 403 para estudiante y docente, 404 si la cuenta no existe', async () => {
    const dir = await directorSession(h);
    const ana = await registerAccount(h, 'ana@unsch.edu.pe');
    await list(ana).expect(401);
    const student = await loginAs(h, 'ana@unsch.edu.pe');
    await list(ana, student).expect(403);
    await h.db.write.user.update({ where: { id: ana }, data: { role: 'teacher' } });
    await list(ana, await loginAs(h, 'ana@unsch.edu.pe')).expect(403);
    await list('3f6b2c1e-0d4a-4a53-9f43-0a1f6a2f8f11', dir.token).expect(404);
  });
});
