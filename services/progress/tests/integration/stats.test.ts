import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PurchaseEventsConsumer } from '../../src/infrastructure/prisma/purchase-events-consumer.js';
import { startHarness, type Harness, type TestUser } from './helpers/harness.js';

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.stop();
});
beforeEach(async () => {
  await h.reset();
});

const as = (u: TestUser) => ({ Authorization: `Bearer ${u.token}` });
async function enroll(u: TestUser, courseId: string) {
  await h.redis.xadd(
    'purchase:events',
    '*',
    'type',
    'enrollment.created',
    'occurredAt',
    new Date().toISOString(),
    'requestId',
    'r',
    'payload',
    JSON.stringify({ userId: u.sub, courseId, type: 'PAID', expiresAt: null }),
  );
  const c = new PurchaseEventsConsumer({
    redis: h.redis.duplicate(),
    db: h.db,
    logger: { info() {}, warn() {}, error() {} },
  });
  await c.runOnce();
  await c.stop();
}
const beat = (u: TestUser, courseId: string, lessonId: string, positionSeconds: number) =>
  request(h.app)
    .post('/progress/heartbeat')
    .set(as(u))
    .send({ courseId, lessonId, positionSeconds });

describe('GET /teacher/courses/{courseId}/stats', () => {
  it('el docente dueño ve el avance agregado (sin datos personales); uno ajeno recibe 404', async () => {
    const teacher = await h.teacher();
    const course = h.outlines.add(4, 75);
    h.outlines.setTeacher(course.courseId, teacher.sub);
    const [a, b, c] = await Promise.all([h.student(), h.student(), h.student()]);
    for (const s of [a, b, c]) await enroll(s, course.courseId);
    for (const l of course.lessons.slice(0, 3)) await beat(a, course.courseId, l.id, 600); // completa 3 de 4
    await beat(b, course.courseId, course.lessons[0]!.id, 100); // empieza
    await h.container.deps.flush.execute();
    const res = await request(h.app)
      .get(`/teacher/courses/${course.courseId}/stats`)
      .set(as(teacher));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      courseId: course.courseId,
      totalLessons: 4,
      enrolled: 3,
      learners: 2,
      completedCourse: 1,
    });
    expect(res.body.averageProgressPct).toBe(Math.round((75 + 0 + 0) / 3));
    expect(res.body.lessons[0]).toMatchObject({ position: 1, completed: 1, started: 2 });
    expect(res.body.lessons[3]).toMatchObject({ position: 4, completed: 0, started: 0 });
    expect(JSON.stringify(res.body)).not.toContain(a.sub);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(
      (
        await request(h.app)
          .get(`/teacher/courses/${course.courseId}/stats`)
          .set(as(await h.teacher()))
      ).status,
    ).toBe(404);
    expect(
      (
        await request(h.app)
          .get(`/teacher/courses/${course.courseId}/stats`)
          .set(as(await h.director()))
      ).status,
    ).toBe(200);
  });

  it('rechaza estudiantes y sin sesión; valida el id; curso inexistente 404', async () => {
    const course = h.outlines.add();
    expect((await request(h.app).get(`/teacher/courses/${course.courseId}/stats`)).status).toBe(
      401,
    );
    expect(
      (
        await request(h.app)
          .get(`/teacher/courses/${course.courseId}/stats`)
          .set(as(await h.student()))
      ).status,
    ).toBe(403);
    expect(
      (
        await request(h.app)
          .get('/teacher/courses/xyz/stats')
          .set(as(await h.teacher()))
      ).status,
    ).toBe(400);
    expect(
      (
        await request(h.app)
          .get(`/teacher/courses/${randomUUID()}/stats`)
          .set(as(await h.teacher()))
      ).status,
    ).toBe(404);
  });
});

describe('GET /admin/top-courses', () => {
  it('la Dirección ve los cursos con más estudiantes activos, con título', async () => {
    const popular = h.outlines.add(2);
    const quiet = h.outlines.add(2);
    for (let i = 0; i < 3; i++) {
      const s = await h.student();
      await enroll(s, popular.courseId);
      await beat(s, popular.courseId, popular.lessons[0]!.id, 10);
    }
    const s = await h.student();
    await enroll(s, quiet.courseId);
    await beat(s, quiet.courseId, quiet.lessons[0]!.id, 10);
    await h.container.deps.flush.execute();
    const res = await request(h.app)
      .get('/admin/top-courses')
      .set(as(await h.director()));
    expect(res.status).toBe(200);
    expect(res.body.windowDays).toBe(30);
    expect(res.body.items[0]).toMatchObject({
      courseId: popular.courseId,
      learners: 3,
      enrolled: 3,
      title: 'Curso de prueba',
    });
    expect(res.body.items[1]).toMatchObject({ courseId: quiet.courseId, learners: 1 });
    expect(
      (
        await request(h.app)
          .get('/admin/top-courses')
          .set(as(await h.teacher()))
      ).status,
    ).toBe(403);
    expect((await request(h.app).get('/admin/top-courses')).status).toBe(401);
  });
});
