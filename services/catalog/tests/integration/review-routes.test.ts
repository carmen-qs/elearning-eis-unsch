import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedPublishedCourse } from './helpers/seed.js';
import { startHarness, type Harness, type TestUser } from './helpers/harness.js';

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

const as = (u: TestUser) => ({ Authorization: `Bearer ${u.token}` });
const enroll = (courseId: string, u: TestUser) =>
  h.redis.sadd(`catalog:dev:enrolled:${courseId}`, u.sub);
const post = (slug: string, u: TestUser, body: object = { rating: 5, comment: 'Muy bueno' }) =>
  request(h.app).post(`/courses/${slug}/reviews`).set(as(u)).send(body);

async function enrolledStudent(courseId: string, name?: string) {
  const s = await h.student(name);
  await enroll(courseId, s);
  return s;
}

describe('POST /courses/{slug}/reviews (FR-022, FR-023)', () => {
  it('201: el estudiante inscrito deja su reseña con su nombre y fecha; no aparece oculta', async () => {
    const c = await seedPublishedCourse(h, {});
    const s = await enrolledStudent(c.id, 'Luis Soto');
    const res = await post(c.slug, s, { rating: 4, comment: '  Buen curso  ' }).expect(201);
    expect(res.body).toMatchObject({
      rating: 4,
      comment: 'Buen curso',
      authorName: 'Luis Soto',
      editedAt: null,
      hidden: false,
    });
    expect(res.body.createdAt).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(await h.db.write.course.findUniqueOrThrow({ where: { id: c.id } })).toMatchObject({
      ratingSum: 4,
      ratingCount: 1,
    });
  });

  it('409 REVIEW_EXISTS al intentar una segunda reseña del mismo curso: una por estudiante y curso', async () => {
    const c = await seedPublishedCourse(h, {});
    const s = await enrolledStudent(c.id);
    await post(c.slug, s).expect(201);
    const dup = await post(c.slug, s, { rating: 1, comment: 'Otra' }).expect(409);
    expect(dup.body.error.code).toBe('REVIEW_EXISTS');
    expect(dup.body.error.message).toMatch(/edita/i);
    expect(await h.db.write.review.count({ where: { courseId: c.id } })).toBe(1);
    // otro estudiante inscrito sí puede
    await post(c.slug, await enrolledStudent(c.id)).expect(201);
  });

  it('403 NOT_ENROLLED para un estudiante no inscrito (inscripción con dev-enroll en Redis)', async () => {
    const c = await seedPublishedCourse(h, {});
    const stranger = await h.student();
    const res = await post(c.slug, stranger).expect(403);
    expect(res.body.error.code).toBe('NOT_ENROLLED');
    expect(await h.db.write.review.count()).toBe(0);
    // al inscribirse ya puede
    await enroll(c.id, stranger);
    await post(c.slug, stranger).expect(201);
  });

  it('401 sin sesión; 403 para docente y Dirección; 403 sin correo verificado; 401 TOKEN_OUTDATED sin name', async () => {
    const c = await seedPublishedCourse(h, {});
    await request(h.app)
      .post(`/courses/${c.slug}/reviews`)
      .send({ rating: 5, comment: 'x' })
      .expect(401);
    for (const u of [await h.teacher(), await h.director()]) await post(c.slug, u).expect(403);
    const unverified = await h.session({ role: 'student', ev: false });
    await enroll(c.id, unverified);
    expect((await post(c.slug, unverified).expect(403)).body.error.code).toBe('EMAIL_NOT_VERIFIED');
    const noName = await h.session({ role: 'student', name: null });
    await enroll(c.id, noName);
    const res = await post(c.slug, noName).expect(401);
    expect(res.body.error.code).toBe('TOKEN_OUTDATED');
  });

  it.each([
    ['valoración 0', { rating: 0, comment: 'x' }, /rating/],
    ['valoración 6', { rating: 6, comment: 'x' }, /rating/],
    ['valoración decimal', { rating: 3.5, comment: 'x' }, /rating/],
    ['valoración como texto', { rating: '5', comment: 'x' }, /rating/],
    ['comentario vacío', { rating: 5, comment: '' }, /comment/],
    ['comentario solo espacios', { rating: 5, comment: '   ' }, /comment/],
    ['comentario de 2001 caracteres', { rating: 5, comment: 'x'.repeat(2001) }, /comment/],
    ['campo no previsto', { rating: 5, comment: 'x', studentId: randomUUID() }, /studentId/],
  ])('400 en español: %s', async (_n, body, field) => {
    const c = await seedPublishedCourse(h, {});
    const s = await enrolledStudent(c.id);
    const res = await post(c.slug, s, body).expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(JSON.stringify(res.body.error.details)).toMatch(field);
    expect(JSON.stringify(res.body)).not.toMatch(/Invalid|expected|received/);
    expect(await h.db.write.review.count()).toBe(0);
  });

  it('un comentario de exactamente 2000 caracteres se acepta', async () => {
    const c = await seedPublishedCourse(h, {});
    await post(c.slug, await enrolledStudent(c.id), {
      rating: 5,
      comment: 'x'.repeat(2000),
    }).expect(201);
  });

  it('404 si el curso no está publicado (borrador, en revisión, rechazado) o no existe', async () => {
    const s = await h.student();
    for (const status of ['draft', 'in_review', 'rejected'] as const) {
      const c = await seedPublishedCourse(h, { status });
      await enroll(c.id, s);
      await post(c.slug, s).expect(404);
    }
    await post('no-existe-123456', s).expect(404);
  });
});

describe('GET y PATCH /courses/{slug}/reviews/me', () => {
  it('edita la reseña: queda marcada como editada y el promedio sustituye la valoración anterior', async () => {
    const c = await seedPublishedCourse(h, {});
    const s = await enrolledStudent(c.id);
    const first = await post(c.slug, s, { rating: 5, comment: 'Excelente' }).expect(201);
    const edited = await request(h.app)
      .patch(`/courses/${c.slug}/reviews/me`)
      .set(as(s))
      .send({ rating: 2, comment: 'Cambié de opinión' })
      .expect(200);
    expect(edited.body).toMatchObject({
      id: first.body.id,
      rating: 2,
      comment: 'Cambié de opinión',
    });
    expect(edited.body.editedAt).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect(await h.db.write.course.findUniqueOrThrow({ where: { id: c.id } })).toMatchObject({
      ratingSum: 2,
      ratingCount: 1,
    });
    expect(await h.db.write.review.count()).toBe(1);
    const mine = await request(h.app).get(`/courses/${c.slug}/reviews/me`).set(as(s)).expect(200);
    expect(mine.body).toMatchObject({ rating: 2, comment: 'Cambié de opinión', hidden: false });
  });

  it('un estudiante no puede editar la reseña de otro: solo toca la suya (o 404 si no tiene)', async () => {
    const c = await seedPublishedCourse(h, {});
    const a = await enrolledStudent(c.id);
    const b = await enrolledStudent(c.id);
    await post(c.slug, a, { rating: 5, comment: 'Reseña de A' }).expect(201);
    await request(h.app)
      .patch(`/courses/${c.slug}/reviews/me`)
      .set(as(b))
      .send({ rating: 1, comment: 'Intento de B' })
      .expect(404);
    await request(h.app).get(`/courses/${c.slug}/reviews/me`).set(as(b)).expect(404);
    expect((await h.db.write.review.findFirstOrThrow()).comment).toBe('Reseña de A');
  });

  it('401 sin sesión; 400 con datos inválidos; 404 con un curso no público', async () => {
    const c = await seedPublishedCourse(h, {});
    const s = await enrolledStudent(c.id);
    await post(c.slug, s).expect(201);
    await request(h.app).get(`/courses/${c.slug}/reviews/me`).expect(401);
    await request(h.app)
      .patch(`/courses/${c.slug}/reviews/me`)
      .send({ rating: 3, comment: 'x' })
      .expect(401);
    await request(h.app)
      .patch(`/courses/${c.slug}/reviews/me`)
      .set(as(s))
      .send({ rating: 9, comment: 'x' })
      .expect(400);
    const draft = await seedPublishedCourse(h, { status: 'draft' });
    await request(h.app).get(`/courses/${draft.slug}/reviews/me`).set(as(s)).expect(404);
  });

  it('GET …/reviews/me muestra la reseña oculta con su estado (sin el motivo)', async () => {
    const c = await seedPublishedCourse(h, {});
    const s = await enrolledStudent(c.id);
    const created = await post(c.slug, s).expect(201);
    await request(h.app)
      .put(`/reviews/${created.body.id}/visibility`)
      .set(as(await h.director()))
      .send({ hidden: true, reason: 'Lenguaje ofensivo' })
      .expect(200);
    const mine = await request(h.app).get(`/courses/${c.slug}/reviews/me`).set(as(s)).expect(200);
    expect(mine.body).toMatchObject({ hidden: true });
    expect(mine.body.hiddenReason).toBeUndefined();
  });
});

describe('PUT /reviews/{id}/visibility: ocultar y mostrar (FR-032)', () => {
  it('docente y estudiante reciben 403; sin sesión 401; sin motivo 400; id inválido 400; inexistente 404', async () => {
    const c = await seedPublishedCourse(h, {});
    const s = await enrolledStudent(c.id);
    const created = await post(c.slug, s).expect(201);
    const url = `/reviews/${created.body.id}/visibility`;
    await request(h.app).put(url).send({ hidden: true, reason: 'x' }).expect(401);
    for (const u of [s, await h.teacher()])
      await request(h.app).put(url).set(as(u)).send({ hidden: true, reason: 'x' }).expect(403);
    const d = await h.director();
    for (const body of [
      { hidden: true },
      { hidden: true, reason: '' },
      { hidden: true, reason: '   ' },
    ]) {
      const res = await request(h.app).put(url).set(as(d)).send(body).expect(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    await request(h.app)
      .put('/reviews/no-es-uuid/visibility')
      .set(as(d))
      .send({ hidden: true, reason: 'x' })
      .expect(400);
    await request(h.app)
      .put(`/reviews/${randomUUID()}/visibility`)
      .set(as(d))
      .send({ hidden: true, reason: 'x' })
      .expect(404);
    expect(
      (await h.db.write.review.findUniqueOrThrow({ where: { id: created.body.id } })).hiddenAt,
    ).toBeNull();
  });

  it('ocultar: queda quién, cuándo y el motivo; ocultar de nuevo → 409; mostrar → vuelve; mostrar otra vez → 409', async () => {
    const c = await seedPublishedCourse(h, {});
    const created = await post(c.slug, await enrolledStudent(c.id)).expect(201);
    const d = await h.director();
    const url = `/reviews/${created.body.id}/visibility`;
    const hid = await request(h.app)
      .put(url)
      .set(as(d))
      .send({ hidden: true, reason: 'Lenguaje ofensivo' })
      .expect(200);
    expect(hid.body).toMatchObject({ hidden: true, hiddenReason: 'Lenguaje ofensivo' });
    expect(
      await h.db.write.review.findUniqueOrThrow({ where: { id: created.body.id } }),
    ).toMatchObject({ hiddenBy: d.sub, hiddenReason: 'Lenguaje ofensivo' });
    expect(
      (
        await request(h.app)
          .put(url)
          .set(as(d))
          .send({ hidden: true, reason: 'otra vez' })
          .expect(409)
      ).body.error.code,
    ).toBe('INVALID_STATE');
    expect(
      (await request(h.app).put(url).set(as(d)).send({ hidden: false }).expect(200)).body,
    ).toMatchObject({ hidden: false });
    await request(h.app).put(url).set(as(d)).send({ hidden: false }).expect(409);
    const audit = await h.db.write.auditLog.findMany({
      where: { courseId: c.id, action: { startsWith: 'review.' } },
      orderBy: { id: 'asc' },
    });
    expect(audit.map((a) => a.action)).toEqual(['review.hidden', 'review.shown']);
  });
});

describe('reseñas ocultas fuera de lo público; promedio y caché (FR-024, FR-028)', () => {
  it('al ocultar, la lista pública la excluye, el promedio la excluye y la caché se invalida; al mostrar, vuelve', async () => {
    const c = await seedPublishedCourse(h, {});
    const s5 = await enrolledStudent(c.id, 'Cinco');
    const s1 = await enrolledStudent(c.id, 'Uno');
    const r5 = await post(c.slug, s5, { rating: 5, comment: 'Excelente' }).expect(201);
    await post(c.slug, s1, { rating: 1, comment: 'Pésimo' }).expect(201);
    await h.container.relay.runOnce();
    // aprovechar la caché vacía: se calientan el detalle, las reseñas y el listado con el promedio actual
    await h.redis.incr(`course:${c.slug}:ver`); // lo que haría el TTL al caducar
    await h.redis.incr('courses:list:ver');
    const detail = await request(h.app).get(`/courses/${c.slug}`).expect(200);
    expect(detail.body.rating).toEqual({ average: 3, count: 2 });
    await request(h.app).get(`/courses/${c.slug}`).expect(200).expect('X-Cache', 'HIT');
    const reviews = await request(h.app).get(`/courses/${c.slug}/reviews`).expect(200);
    expect(reviews.body.items.map((r: { authorName: string }) => r.authorName).sort()).toEqual([
      'Cinco',
      'Uno',
    ]);
    await request(h.app).get(`/courses/${c.slug}/reviews`).expect(200).expect('X-Cache', 'HIT');
    expect((await request(h.app).get('/courses').expect(200)).body.items[0].rating).toEqual({
      average: 3,
      count: 2,
    });
    await request(h.app).get('/courses').expect(200).expect('X-Cache', 'HIT');
    const listVersionBefore = await h.redis.get('courses:list:ver');

    // la Dirección oculta la reseña de 1 estrella
    const hide = await request(h.app).get(`/courses/${c.slug}/reviews`).expect(200);
    const oneStar = hide.body.items.find((r: { rating: number }) => r.rating === 1);
    await request(h.app)
      .put(`/reviews/${oneStar.id}/visibility`)
      .set(as(await h.director()))
      .send({ hidden: true, reason: 'Lenguaje ofensivo' })
      .expect(200);
    await h.container.relay.runOnce(); // el outbox invalida la caché

    expect(Number(await h.redis.get('courses:list:ver'))).toBe(Number(listVersionBefore) + 1);
    const detail2 = await request(h.app).get(`/courses/${c.slug}`).expect(200);
    expect(detail2.headers['x-cache']).toBe('MISS');
    expect(detail2.body.rating).toEqual({ average: 5, count: 1 });
    const reviews2 = await request(h.app).get(`/courses/${c.slug}/reviews`).expect(200);
    expect(reviews2.headers['x-cache']).toBe('MISS');
    expect(reviews2.body).toMatchObject({ total: 1, rating: { average: 5, count: 1 } });
    expect(reviews2.body.items.map((r: { authorName: string }) => r.authorName)).toEqual(['Cinco']);
    expect(JSON.stringify(reviews2.body)).not.toMatch(/Pésimo|ofensivo|hidden/i);
    const list2 = await request(h.app).get('/courses').expect(200);
    expect(list2.headers['x-cache']).toBe('MISS');
    expect(list2.body.items[0].rating).toEqual({ average: 5, count: 1 });
    // el filtro por valoración mínima también usa el promedio nuevo
    expect((await request(h.app).get('/courses?minRating=4.5').expect(200)).body.total).toBe(1);

    // volver a mostrarla restaura el promedio
    await request(h.app)
      .put(`/reviews/${oneStar.id}/visibility`)
      .set(as(await h.director()))
      .send({ hidden: false })
      .expect(200);
    await h.container.relay.runOnce();
    expect((await request(h.app).get(`/courses/${c.slug}`).expect(200)).body.rating).toEqual({
      average: 3,
      count: 2,
    });
    expect(r5.body.id).toBeTruthy();
  });

  it('crear o editar una reseña NO invalida el listado (se actualiza por TTL) y publica course.reviewed sin el comentario', async () => {
    const c = await seedPublishedCourse(h, { teacherId: randomUUID() });
    const s = await enrolledStudent(c.id, 'Luis Soto');
    await request(h.app).get('/courses').expect(200); // calienta el listado
    await request(h.app).get(`/courses/${c.slug}`).expect(200);
    const listVer = await h.redis.get('courses:list:ver');
    const detailVer = await h.redis.get(`course:${c.slug}:ver`);

    await post(c.slug, s, { rating: 5, comment: 'Comentario privado' }).expect(201);
    await request(h.app)
      .patch(`/courses/${c.slug}/reviews/me`)
      .set(as(s))
      .send({ rating: 4, comment: 'Otro comentario' })
      .expect(200);
    await h.container.relay.runOnce();

    expect(await h.redis.get('courses:list:ver')).toBe(listVer);
    expect(await h.redis.get(`course:${c.slug}:ver`)).toBe(detailVer);
    await request(h.app).get('/courses').expect(200).expect('X-Cache', 'HIT'); // sigue sirviéndose de la caché

    const events = await h.redis.xrange('catalog:events', '-', '+');
    expect(events).toHaveLength(2);
    const field = (e: [string, string[]], k: string) => e[1][e[1].indexOf(k) + 1]!;
    expect(events.map((e) => JSON.parse(field(e, 'payload')).action)).toEqual([
      'created',
      'edited',
    ]);
    expect(events.every((e) => field(e, 'type') === 'course.reviewed')).toBe(true);
    expect(JSON.stringify(events)).not.toMatch(/Comentario privado|Otro comentario|Luis Soto/);
  });

  it('las reseñas públicas van de la más reciente a la más antigua y paginadas', async () => {
    const c = await seedPublishedCourse(h, {});
    for (let i = 0; i < 3; i++) {
      const s = await enrolledStudent(c.id, `Estudiante ${i}`);
      await post(c.slug, s, { rating: 5, comment: `Comentario ${i}` }).expect(201);
      await new Promise((r) => setTimeout(r, 15));
    }
    const p1 = await request(h.app).get(`/courses/${c.slug}/reviews?pageSize=2`).expect(200);
    expect(p1.body.items.map((r: { authorName: string }) => r.authorName)).toEqual([
      'Estudiante 2',
      'Estudiante 1',
    ]);
    const p2 = await request(h.app).get(`/courses/${c.slug}/reviews?pageSize=2&page=2`).expect(200);
    expect(p2.body.items.map((r: { authorName: string }) => r.authorName)).toEqual([
      'Estudiante 0',
    ]);
  });
});
