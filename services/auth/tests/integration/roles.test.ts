import { decodeJwt } from 'jose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedDirector } from '../../src/application/use-cases/seed-director.js';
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

const put = (id: string, token: string | undefined, body: unknown) => {
  const r = request(h.app).put(`/users/${id}/role`);
  return (token ? r.set('Authorization', `Bearer ${token}`) : r).send(body as object);
};

describe('PUT /users/{userId}/role', () => {
  it('200: la Dirección asigna docente, queda registrado y el nuevo token trae el rol', async () => {
    const dir = await directorSession(h);
    const id = await registerAccount(h, 'ana@unsch.edu.pe');
    const res = await put(id, dir.token, { role: 'teacher' }).expect(200);
    expect(res.body).toMatchObject({ id, role: 'teacher' });
    expect(res.body.passwordHash).toBeUndefined();

    const change = await h.db.write.roleChange.findFirstOrThrow({ where: { targetUserId: id } });
    expect(change).toMatchObject({ changedBy: dir.id, fromRole: 'student', toRole: 'teacher' });
    expect(
      await h.db.write.securityEvent.count({ where: { type: 'role_changed', userId: id } }),
    ).toBe(1);

    const token = await loginAs(h, 'ana@unsch.edu.pe');
    expect(decodeJwt(token).role).toBe('teacher');
  });

  it('400: rol inválido, uuid inválido y mismo rol', async () => {
    const dir = await directorSession(h);
    const id = await registerAccount(h, 'ana@unsch.edu.pe');
    await put(id, dir.token, { role: 'admin' }).expect(400);
    await put(id, dir.token, {}).expect(400);
    await put('no-es-uuid', dir.token, { role: 'teacher' }).expect(400);
    const same = await put(id, dir.token, { role: 'student' }).expect(400);
    expect(same.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('401 sin token', async () => {
    const id = await registerAccount(h, 'ana@unsch.edu.pe');
    await put(id, undefined, { role: 'teacher' }).expect(401);
  });

  it('403 para estudiante y docente; el rol no cambia', async () => {
    const id = await registerAccount(h, 'ana@unsch.edu.pe');
    const student = await loginAs(h, 'ana@unsch.edu.pe');
    const target = await registerAccount(h, 'luis@unsch.edu.pe');
    const res = await put(target, student, { role: 'director' }).expect(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    await h.db.write.user.update({ where: { id }, data: { role: 'teacher' } });
    const teacher = await loginAs(h, 'ana@unsch.edu.pe');
    await put(target, teacher, { role: 'director' }).expect(403);
    expect((await h.db.write.user.findUniqueOrThrow({ where: { id: target } })).role).toBe(
      'student',
    );
  });

  it('404: cuenta inexistente', async () => {
    const dir = await directorSession(h);
    await put('3f6b2c1e-0d4a-4a53-9f43-0a1f6a2f8f11', dir.token, { role: 'teacher' }).expect(404);
  });
});

describe('seed de la Dirección al arrancar', () => {
  const seed = { name: 'Dirección EIS', email: 'direccion@unsch.edu.pe', password: PASSWORD };

  it('crea la cuenta, es idempotente y permite iniciar sesión como Dirección', async () => {
    await seedDirector(h.container.deps, seed);
    await seedDirector(h.container.deps, seed);
    expect(await h.db.write.user.count({ where: { role: 'director' } })).toBe(1);
    const token = await loginAs(h, seed.email);
    const claims = decodeJwt(token);
    expect(claims.role).toBe('director');
    expect(claims.ev).toBe(true);
  });

  it('dos arranques simultáneos no crean dos cuentas', async () => {
    await Promise.all([seedDirector(h.container.deps, seed), seedDirector(h.container.deps, seed)]);
    expect(await h.db.write.user.count({ where: { role: 'director' } })).toBe(1);
  });
});
