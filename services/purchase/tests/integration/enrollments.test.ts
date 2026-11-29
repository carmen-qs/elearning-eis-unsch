import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './helpers/harness.js';

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.stop();
});

const day = 86_400_000;
let free: ReturnType<Harness['courses']['add']>;
beforeEach(async () => {
  await h.reset();
  free = h.courses.add({
    slug: 'intro-gratis',
    modality: 'free_limited',
    priceCents: null,
    accessWindow: { start: new Date(Date.now() - day), end: new Date(Date.now() + 2 * day) },
  });
});

const enroll = (token: string, courseSlug = 'intro-gratis') =>
  request(h.app)
    .post('/enrollments/free')
    .set('Authorization', `Bearer ${token}`)
    .send({ courseSlug });
const get = (token: string, path: string) =>
  request(h.app).get(path).set('Authorization', `Bearer ${token}`);

describe('POST /enrollments/free', () => {
  it('201 con vencimiento al fin de la ventana y evento; repetir da 200 sin duplicar', async () => {
    const s = await h.student();
    const res = await enroll(s.token);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ type: 'FREE', hasAccess: true, courseId: free.id });
    expect(res.body.expiresAt).toBe(free.accessWindow!.end.toISOString());
    const again = await enroll(s.token);
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(res.body.id);
    const [row] = await h.db.$queryRawUnsafe<Array<{ n: bigint }>>(
      'SELECT count(*) AS n FROM purchase.enrollments',
    );
    expect(Number(row!.n)).toBe(1);
  });

  it('20 inscripciones simultáneas del mismo estudiante crean una sola', async () => {
    const s = await h.student();
    const rs = await Promise.all(Array.from({ length: 20 }, () => enroll(s.token)));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
    expect(rs.every((r) => r.status === 200 || r.status === 201)).toBe(true);
  });

  it('rechaza ventana no iniciada (422), cerrada (422), curso de pago (422), inexistente (404)', async () => {
    const s = await h.student();
    h.courses.add({
      slug: 'pronto',
      modality: 'free_limited',
      priceCents: null,
      accessWindow: { start: new Date(Date.now() + day), end: new Date(Date.now() + 3 * day) },
    });
    h.courses.add({
      slug: 'cerrado',
      modality: 'free_limited',
      priceCents: null,
      accessWindow: { start: new Date(Date.now() - 3 * day), end: new Date(Date.now() - day) },
    });
    h.courses.add({ slug: 'pago' });
    expect((await enroll(s.token, 'pronto')).body.error.code).toBe('ACCESS_WINDOW_NOT_STARTED');
    expect((await enroll(s.token, 'cerrado')).body.error.code).toBe('ACCESS_WINDOW_CLOSED');
    expect((await enroll(s.token, 'pago')).body.error.code).toBe('COURSE_NOT_FREE');
    expect((await enroll(s.token, 'nada')).status).toBe(404);
  });

  it('autorización y validación', async () => {
    expect((await request(h.app).post('/enrollments/free').send({ courseSlug: 'x' })).status).toBe(
      401,
    );
    expect((await enroll((await h.session({ ev: false })).token)).status).toBe(403);
    expect((await enroll((await h.teacher()).token)).status).toBe(403);
    const s = await h.student();
    expect(
      (
        await request(h.app)
          .post('/enrollments/free')
          .set('Authorization', `Bearer ${s.token}`)
          .send({})
      ).status,
    ).toBe(400);
  });
});

describe('acceso y vencimiento', () => {
  it('lista inscripciones y consulta el acceso propio', async () => {
    const s = await h.student();
    await enroll(s.token);
    const list = await get(s.token, '/enrollments/me');
    expect(list.body.items).toHaveLength(1);
    const access = await get(s.token, `/enrollments/me/${free.id}/access`);
    expect(access.body).toMatchObject({ hasAccess: true, type: 'FREE' });
    const none = await get(s.token, `/enrollments/me/${randomUUID()}/access`);
    expect(none.body).toEqual({ hasAccess: false, type: null, expiresAt: null });
    expect((await get(s.token, '/enrollments/me/no-uuid/access')).status).toBe(400);
    expect((await get((await h.student()).token, '/enrollments/me')).body.items).toEqual([]);
  });

  it('al vencer la ventana el acceso se cierra y el evento se publica una sola vez', async () => {
    const s = await h.student();
    await enroll(s.token);
    // Se adelanta el vencimiento: la ventana cierra "ahora".
    await h.db.$executeRawUnsafe(
      `UPDATE purchase.enrollments SET expires_at = now() - interval '1 second'`,
    );
    const access = await get(s.token, `/enrollments/me/${free.id}/access`);
    expect(access.body.hasAccess).toBe(false);
    expect((await get(s.token, '/enrollments/me')).body.items[0].hasAccess).toBe(false);
    expect(await h.container.deps.expire.execute()).toBe(1);
    expect(await h.container.deps.expire.execute()).toBe(0);
    await h.container.relay.runOnce();
    const expired = (await h.redis.xrange('purchase:events', '-', '+')).filter(
      (e) =>
        e[1][1] === 'enrollment.expired' &&
        (JSON.parse(e[1][7] as string) as { userId: string }).userId === s.sub,
    );
    expect(expired).toHaveLength(1);
    // DA-004: no puede reinscribirse
    const again = await enroll(s.token);
    expect(again.status).toBe(200);
    expect(again.body.hasAccess).toBe(false);
  });

  it('dos instancias ejecutando el vencimiento a la vez no duplican eventos', async () => {
    const students = await Promise.all(Array.from({ length: 5 }, () => h.student()));
    for (const s of students) await enroll(s.token);
    await h.db.$executeRawUnsafe(
      `UPDATE purchase.enrollments SET expires_at = now() - interval '1 second'`,
    );
    const counts = await Promise.all([
      h.container.deps.expire.execute(),
      h.container.deps.expire.execute(),
      h.container.deps.expire.execute(),
    ]);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(5);
  });
});
