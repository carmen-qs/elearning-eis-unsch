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

describe('GET /admin/metrics', () => {
  it('la Dirección ve conteos por rol, usuarios activos y sesiones abiertas (sin datos personales)', async () => {
    const dir = await directorSession(h);
    await registerAccount(h, 'ana@unsch.edu.pe');
    await registerAccount(h, 'luis@unsch.edu.pe');
    await loginAs(h, 'ana@unsch.edu.pe');
    const res = await request(h.app)
      .get('/admin/metrics')
      .set('Authorization', `Bearer ${dir.token}`);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body.users.total).toBeGreaterThanOrEqual(3);
    expect(res.body.users.byRole.director).toBeGreaterThanOrEqual(1);
    expect(res.body.users.byRole.student).toBeGreaterThanOrEqual(2);
    expect(res.body.activeUsers.last24h).toBeGreaterThanOrEqual(2); // la Dirección y Ana
    expect(res.body.activeUsers.last7d).toBeGreaterThanOrEqual(res.body.activeUsers.last24h);
    expect(res.body.openSessions).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(res.body)).not.toMatch(/@|email|name/i);
  });

  it('401 sin sesión y 403 para estudiantes', async () => {
    await registerAccount(h, 'ana@unsch.edu.pe');
    const token = await loginAs(h, 'ana@unsch.edu.pe');
    expect((await request(h.app).get('/admin/metrics')).status).toBe(401);
    expect(
      (await request(h.app).get('/admin/metrics').set('Authorization', `Bearer ${token}`)).status,
    ).toBe(403);
  });
});
