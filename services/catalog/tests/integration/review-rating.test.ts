import type { Server } from 'node:http';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedPublishedCourse } from './helpers/seed.js';
import { startHarness, type Harness, type TestUser } from './helpers/harness.js';

let h: Harness;
let server: Server;
beforeAll(async () => {
  h = await startHarness();
  server = h.app.listen(0);
});
afterAll(async () => {
  server.close();
  await h.stop();
});
beforeEach(async () => {
  await h.reset();
});

const as = (u: TestUser) => ({ Authorization: `Bearer ${u.token}` });
const enroll = (courseId: string, u: TestUser) =>
  h.redis.sadd(`catalog:dev:enrolled:${courseId}`, u.sub);

/** Compara los contadores desnormalizados con el agregado de las reseñas visibles. */
async function expectCoherent(courseId: string) {
  const [agg] = await h.db.write.$queryRaw<Array<{ sum: bigint | null; n: bigint }>>`
    SELECT sum(rating) AS sum, count(*) AS n FROM catalog.reviews WHERE course_id = ${courseId}::uuid AND hidden_at IS NULL`;
  const course = await h.db.write.$queryRaw<
    Array<{ rating_sum: number; rating_count: number; avg: number | null }>
  >`
    SELECT rating_sum, rating_count, rating_avg::float8 AS avg FROM catalog.courses WHERE id = ${courseId}::uuid`;
  const expectedSum = Number(agg!.sum ?? 0);
  const expectedCount = Number(agg!.n);
  expect(course[0]!.rating_sum).toBe(expectedSum);
  expect(course[0]!.rating_count).toBe(expectedCount);
  if (expectedCount === 0) expect(course[0]!.avg).toBeNull();
  else expect(course[0]!.avg).toBeCloseTo(expectedSum / expectedCount, 2);
  return { sum: expectedSum, count: expectedCount };
}

describe('coherencia de la valoración desnormalizada (research R-13, SC-007)', () => {
  it('50 reseñas simultáneas más ediciones y ocultamientos dejan rating_sum y rating_count iguales al agregado', async () => {
    const course = await seedPublishedCourse(h, {});
    const director = await h.director();
    const students = await Promise.all(
      Array.from({ length: 50 }, (_, i) => h.student(`Estudiante ${i}`)),
    );
    await Promise.all(students.map((s) => enroll(course.id, s)));

    // 50 reseñas a la vez, con valoraciones distintas
    const created = await Promise.all(
      students.map((s, i) =>
        request(server)
          .post(`/courses/${course.slug}/reviews`)
          .set(as(s))
          .send({ rating: (i % 5) + 1, comment: `Comentario ${i}` }),
      ),
    );
    expect(created.every((r) => r.status === 201)).toBe(true);
    const afterCreate = await expectCoherent(course.id);
    expect(afterCreate.count).toBe(50);

    // 20 ediciones a la vez (cambian la valoración: se sustituye, no se suma)
    const edits = await Promise.all(
      students.slice(0, 20).map((s, i) =>
        request(server)
          .patch(`/courses/${course.slug}/reviews/me`)
          .set(as(s))
          .send({ rating: ((i + 2) % 5) + 1, comment: 'Editada' }),
      ),
    );
    expect(edits.every((r) => r.status === 200)).toBe(true);
    expect((await expectCoherent(course.id)).count).toBe(50);

    // 15 ocultamientos a la vez por la Dirección (algunas de las editadas, otras no)
    const ids = created.map((r) => r.body.id as string);
    const toHide = [...ids.slice(5, 15), ...ids.slice(30, 35)];
    const hidden = await Promise.all(
      toHide.map((id) =>
        request(server)
          .put(`/reviews/${id}/visibility`)
          .set(as(director))
          .send({ hidden: true, reason: 'Comentario inapropiado' }),
      ),
    );
    expect(hidden.every((r) => r.status === 200)).toBe(true);
    expect((await expectCoherent(course.id)).count).toBe(35);

    // se vuelven a mostrar 6, mientras otros estudiantes editan a la vez
    const reshow = toHide
      .slice(0, 6)
      .map((id) =>
        request(server).put(`/reviews/${id}/visibility`).set(as(director)).send({ hidden: false }),
      );
    const moreEdits = students
      .slice(20, 30)
      .map((s) =>
        request(server)
          .patch(`/courses/${course.slug}/reviews/me`)
          .set(as(s))
          .send({ rating: 1, comment: 'Cambio de opinión' }),
      );
    const mixed = await Promise.all([...reshow, ...moreEdits]);
    expect(mixed.every((r) => r.status === 200)).toBe(true);
    expect((await expectCoherent(course.id)).count).toBe(41);
  }, 120_000);

  it('el mismo estudiante enviando 5 veces a la vez deja UNA reseña (201) y 4 rechazos (409)', async () => {
    const course = await seedPublishedCourse(h, {});
    const s = await h.student();
    await enroll(course.id, s);
    const res = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(server)
          .post(`/courses/${course.slug}/reviews`)
          .set(as(s))
          .send({ rating: 5, comment: 'Excelente' }),
      ),
    );
    expect(res.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409]);
    expect(
      res.filter((r) => r.status === 409).every((r) => r.body.error.code === 'REVIEW_EXISTS'),
    ).toBe(true);
    expect(await expectCoherent(course.id)).toEqual({ sum: 5, count: 1 });
    expect(await h.db.write.review.count({ where: { courseId: course.id } })).toBe(1);
  });

  it('editar y ocultar la misma reseña a la vez no se interbloquea ni descuadra el promedio', async () => {
    const course = await seedPublishedCourse(h, {});
    const director = await h.director();
    const s = await h.student();
    await enroll(course.id, s);
    const created = await request(server)
      .post(`/courses/${course.slug}/reviews`)
      .set(as(s))
      .send({ rating: 5, comment: 'Excelente' })
      .expect(201);
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        i % 2 === 0
          ? request(server)
              .patch(`/courses/${course.slug}/reviews/me`)
              .set(as(s))
              .send({ rating: (i % 5) + 1, comment: 'Edición' })
          : request(server)
              .put(`/reviews/${created.body.id}/visibility`)
              .set(as(director))
              .send({ hidden: i % 4 === 1, reason: 'Motivo' }),
      ),
    );
    expect(results.every((r) => [200, 409].includes(r.status))).toBe(true);
    await expectCoherent(course.id);
  });
});
