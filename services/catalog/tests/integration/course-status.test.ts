import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedPublishedCourse } from './helpers/seed.js';
import { startHarness, type Harness, type TestUser } from './helpers/harness.js';

// Spec 017 (US5, T065): «Próximamente», publicar y retirar del catálogo.

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h.stop();
});
beforeEach(async () => {
  await h.reset();
  h.container.relay.start();
});
afterEach(async () => {
  await h.container.relay.stop();
});
const as = (u: TestUser) => ({ Authorization: `Bearer ${u.token}` });
async function until(check: () => Promise<boolean>, ms = 5_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    h.container.relay.kick();
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('tiempo agotado');
}

describe('estado del curso por la Dirección', () => {
  it('aprobar como «Próximamente»: se ve en el catálogo sin poder comprarse; luego se publica', async () => {
    const d = await h.director();
    const c = await seedPublishedCourse(h, { status: 'in_review', title: 'Seguridad web' });
    const sub = await h.db.write.submission.create({
      data: { courseId: c.id, kind: 'initial', status: 'pending', submittedBy: randomUUID() },
    });
    await request(h.app)
      .post(`/director/submissions/${sub.id}/approve`)
      .set(as(d))
      .send({ as: 'coming_soon' })
      .expect(200);
    await until(async () => (await request(h.app).get(`/courses/${c.slug}`)).status === 200);
    const detail = await request(h.app).get(`/courses/${c.slug}`).expect(200);
    expect(detail.body).toMatchObject({ status: 'coming_soon', available: false });
    const list = await request(h.app).get('/courses').expect(200);
    expect(list.body.items.find((i: { id: string }) => i.id === c.id)).toMatchObject({
      status: 'coming_soon',
      available: false,
    });

    const pub = await request(h.app)
      .post(`/director/courses/${c.id}/status`)
      .set(as(d))
      .send({ action: 'publish' })
      .expect(200);
    expect(pub.body.status).toBe('published');
    await until(
      async () => (await request(h.app).get(`/courses/${c.slug}`)).body?.available === true,
    );
  });

  it('retirar exige motivo, audita y saca el curso del catálogo', async () => {
    const d = await h.director();
    const c = await seedPublishedCourse(h, {});
    await request(h.app).get(`/courses/${c.slug}`).expect(200);
    const bad = await request(h.app)
      .post(`/director/courses/${c.id}/status`)
      .set(as(d))
      .send({ action: 'retire' })
      .expect(400);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');
    await request(h.app)
      .post(`/director/courses/${c.id}/status`)
      .set(as(d))
      .send({ action: 'retire', reason: 'Contenido desactualizado' })
      .expect(200);
    const row = await h.db.write.auditLog.findFirstOrThrow({
      where: { courseId: c.id, action: 'course.retired' },
    });
    expect(row.after).toMatchObject({ status: 'draft', reason: 'Contenido desactualizado' });
    await until(async () => (await request(h.app).get(`/courses/${c.slug}`)).status === 404);
    const list = await request(h.app).get('/courses').expect(200);
    expect(list.body.items.map((i: { id: string }) => i.id)).not.toContain(c.id);
    // transición no válida: ya es borrador
    const again = await request(h.app)
      .post(`/director/courses/${c.id}/status`)
      .set(as(d))
      .send({ action: 'retire', reason: 'Contenido desactualizado' })
      .expect(409);
    expect(again.body.error.code).toBe('INVALID_TRANSITION');
  });

  it('solo la Dirección: el docente dueño recibe 403', async () => {
    const t = await h.teacher();
    const c = await seedPublishedCourse(h, { teacherId: t.sub });
    await request(h.app)
      .post(`/director/courses/${c.id}/status`)
      .set(as(t))
      .send({ action: 'coming_soon' })
      .expect(403);
    await request(h.app)
      .post(`/director/courses/${c.id}/status`)
      .send({ action: 'coming_soon' })
      .expect(401);
  });
});
