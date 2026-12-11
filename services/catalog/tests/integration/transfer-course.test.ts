import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { TeacherProfile } from '../../src/application/ports/teacher-directory.js';
import { DomainError } from '../../src/domain/errors.js';
import { seedPublishedCourse } from './helpers/seed.js';
import { startHarness, type Harness, type TestUser } from './helpers/harness.js';

// Spec 017 (US3, T054): transferir un curso conserva todo y cambia quién lo administra.

let h: Harness;
const profiles = new Map<string, TeacherProfile>();
let authDown = false;
beforeAll(async () => {
  h = await startHarness();
  h.container.directorDeps.teachers = {
    profile: async (id) => {
      if (authDown) throw new DomainError('AUTH_UNAVAILABLE', 'No se pudo consultar la cuenta');
      return profiles.get(id) ?? null;
    },
  };
});
afterAll(async () => {
  await h.stop();
});
afterEach(async () => {
  await h.container.relay.stop();
});
beforeEach(async () => {
  await h.reset();
  profiles.clear();
  authDown = false;
});

const as = (u: TestUser) => ({ Authorization: `Bearer ${u.token}` });
async function until(check: () => Promise<boolean>, ms = 5_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('tiempo agotado');
}

describe('POST /director/courses/{id}/transfer', () => {
  it('el público ve el docente nuevo, la búsqueda lo encuentra y el nuevo lo administra', async () => {
    const director = await h.director();
    const before = await h.teacher('Rosa Tineo');
    const after = await h.teacher('Luis Huamán');
    profiles.set(after.sub, { id: after.sub, name: 'Luis Huamán', role: 'teacher' });
    const c = await seedPublishedCourse(h, {
      title: 'Introducción a SQL',
      teacherId: before.sub,
      teacherName: 'Rosa Tineo',
      ratings: [5, 4],
    });
    // calienta la caché pública con el nombre anterior
    expect((await request(h.app).get(`/courses/${c.slug}`).expect(200)).body.teacher.name).toBe(
      'Rosa Tineo',
    );

    const res = await request(h.app)
      .post(`/director/courses/${c.id}/transfer`)
      .set(as(director))
      .send({ teacherId: after.sub })
      .expect(200);
    expect(res.body.teacher).toEqual({ id: after.sub, name: 'Luis Huamán' });
    const audit = await h.db.write.auditLog.findFirstOrThrow({
      where: { courseId: c.id, action: 'course.transferred' },
    });
    expect(audit.actorId).toBe(director.sub);

    h.container.relay.start();
    h.container.relay.kick();
    await until(
      async () =>
        (await request(h.app).get(`/courses/${c.slug}`)).body?.teacher?.name === 'Luis Huamán',
    );
    const listed = await request(h.app)
      .get('/director/courses?q=huam')
      .set(as(director))
      .expect(200);
    expect(listed.body.items[0]).toMatchObject({
      id: c.id,
      teacher: { id: after.sub, name: 'Luis Huamán' },
    });
    const found = await request(h.app).get('/courses?q=huaman').expect(200);
    expect(found.body.items.map((i: { id: string }) => i.id)).toContain(c.id);

    // reseñas intactas
    const detail = await request(h.app).get(`/courses/${c.slug}`).expect(200);
    expect(detail.body.ratingCount ?? detail.body.rating?.count).toBe(2);

    // el anterior ya no administra; el nuevo sí
    await request(h.app).get(`/teacher/courses/${c.id}`).set(as(after)).expect(200);
    const old = await request(h.app).get(`/teacher/courses/${c.id}`).set(as(before));
    expect([403, 404]).toContain(old.status);
    const oldVideos = await request(h.app).get(`/teacher/courses/${c.id}/videos`).set(as(before));
    expect([403, 404]).toContain(oldVideos.status);
    await request(h.app).get(`/teacher/courses/${c.id}/videos`).set(as(after)).expect(200);
  });

  it('errores: mismo docente 409, destino no docente 422, auth caído 503, curso inexistente 404', async () => {
    const director = await h.director();
    const t = await h.teacher('Rosa Tineo');
    profiles.set(t.sub, { id: t.sub, name: 'Rosa Tineo', role: 'teacher' });
    const studentId = randomUUID();
    profiles.set(studentId, { id: studentId, name: 'Ana', role: 'student' });
    const c = await seedPublishedCourse(h, { teacherId: t.sub, teacherName: 'Rosa Tineo' });
    const send = (teacherId: string, courseId = c.id) =>
      request(h.app)
        .post(`/director/courses/${courseId}/transfer`)
        .set(as(director))
        .send({ teacherId });
    expect((await send(t.sub).expect(409)).body.error.code).toBe('SAME_TEACHER');
    expect((await send(studentId).expect(422)).body.error.code).toBe('TARGET_NOT_TEACHER');
    expect((await send(randomUUID()).expect(422)).body.error.code).toBe('TARGET_NOT_TEACHER');
    await send(randomUUID(), randomUUID()).expect(404);
    await request(h.app)
      .post(`/director/courses/${c.id}/transfer`)
      .set(as(director))
      .send({ teacherId: 'no-uuid' })
      .expect(400);
    authDown = true;
    expect((await send(randomUUID()).expect(503)).body.error.code).toBe('AUTH_UNAVAILABLE');
    const row = await h.db.write.course.findUniqueOrThrow({ where: { id: c.id } });
    expect(row.teacherId).toBe(t.sub);
  });

  it('solo la Dirección: sin sesión 401; docente y alumno 403', async () => {
    const c = await seedPublishedCourse(h, {});
    const body = { teacherId: randomUUID() };
    const path = `/director/courses/${c.id}/transfer`;
    await request(h.app).post(path).send(body).expect(401);
    for (const u of [await h.teacher(), await h.student()])
      await request(h.app).post(path).set(as(u)).send(body).expect(403);
  });

  it('los videos y las subidas en curso siguen en las clases del curso transferido', async () => {
    const director = await h.director();
    const before = await h.teacher();
    const after = await h.teacher('Luis Huamán');
    profiles.set(after.sub, { id: after.sub, name: 'Luis Huamán', role: 'teacher' });
    const c = await seedPublishedCourse(h, { teacherId: before.sub });
    const videosBefore = await h.db.write.$queryRawUnsafe<Array<{ n: bigint }>>(
      `SELECT count(*) AS n FROM catalog.lessons WHERE course_id = $1::uuid`,
      c.id,
    );
    await request(h.app)
      .post(`/director/courses/${c.id}/transfer`)
      .set(as(director))
      .send({ teacherId: after.sub })
      .expect(200);
    const videosAfter = await h.db.write.$queryRawUnsafe<Array<{ n: bigint }>>(
      `SELECT count(*) AS n FROM catalog.lessons WHERE course_id = $1::uuid`,
      c.id,
    );
    expect(videosAfter[0]!.n).toBe(videosBefore[0]!.n);
  });
});
