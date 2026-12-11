import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedCategory, seedPublishedCourse } from './helpers/seed.js';
import { startHarness, type Harness, type TestUser } from './helpers/harness.js';

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
  h.container.relay.start();
});
afterAll(async () => {
  await h.container.relay.stop();
  await h.stop();
});
beforeEach(async () => {
  await h.container.relay.stop();
  await h.reset();
  h.purger.calls.length = 0;
  h.container.relay.start();
});

const as = (u: TestUser) => ({ Authorization: `Bearer ${u.token}` });

/** Crea un curso completo con la API del docente y lo envía a revisión. Devuelve ids y slug. */
async function submitCourse(t: TestUser, categoryId?: string) {
  const catId = categoryId ?? (await seedCategory(h, { slug: `cat-${randomUUID().slice(0, 6)}` }));
  const created = await request(h.app)
    .post('/teacher/courses')
    .set(as(t))
    .send({
      title: 'Bases de datos relacionales',
      description: 'SQL desde cero',
      categoryId: catId,
      modality: 'paid',
      priceCents: 9900,
    })
    .expect(201);
  const id = created.body.id as string;
  await request(h.app)
    .put(`/teacher/courses/${id}/syllabus`)
    .set(as(t))
    .send({
      version: 1,
      sections: [{ title: 'Intro', lessons: [{ title: 'SQL', durationSeconds: 600 }] }],
    })
    .expect(200);
  await request(h.app).post(`/teacher/courses/${id}/submit`).set(as(t)).expect(200);
  const submission = await h.db.write.submission.findFirstOrThrow({
    where: { courseId: id, status: 'pending' },
  });
  return { id, slug: created.body.slug as string, submissionId: submission.id, categoryId: catId };
}

/** Espera (con tope) a que el detalle público devuelva el estado esperado; devuelve cuánto tardó. */
async function waitForDetail(
  slug: string,
  predicate: (r: request.Response) => boolean,
  timeoutMs = 5_000,
) {
  const started = Date.now();
  for (;;) {
    const res = await request(h.app).get(`/courses/${slug}`);
    if (predicate(res)) return { res, ms: Date.now() - started };
    if (Date.now() - started > timeoutMs)
      throw new Error(`no se actualizó en ${timeoutMs} ms (último: ${res.status})`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

describe('publicación: del envío al catálogo (SC-004, SC-006)', () => {
  it('FR-028: el envío y la revisión dicen cuántas clases no tienen video, sin impedir el envío', async () => {
    const t = await h.teacher();
    const catId = await seedCategory(h, { slug: `cat-${randomUUID().slice(0, 6)}` });
    const created = await request(h.app)
      .post('/teacher/courses')
      .set(as(t))
      .send({
        title: 'Redes',
        description: 'Capas',
        categoryId: catId,
        modality: 'paid',
        priceCents: 1900,
      })
      .expect(201);
    const id = created.body.id as string;
    const syllabus = await request(h.app)
      .put(`/teacher/courses/${id}/syllabus`)
      .set(as(t))
      .send({
        version: 1,
        sections: [
          {
            title: 'Intro',
            lessons: [
              { title: 'OSI', durationSeconds: 600 },
              { title: 'TCP', durationSeconds: 600 },
            ],
          },
        ],
      })
      .expect(200);
    const first = syllabus.body.sections[0].lessons[0].id as string;
    await h.db.write.$executeRawUnsafe(
      `UPDATE catalog.lessons SET stream_video_uid = '${'f'.repeat(32)}' WHERE id = '${first}'::uuid`,
    );
    const sent = await request(h.app).post(`/teacher/courses/${id}/submit`).set(as(t)).expect(200);
    expect(sent.body.lessonsWithoutVideo).toBe(1);
    const d = await h.director();
    const inbox = await request(h.app).get('/director/submissions').set(as(d)).expect(200);
    expect(
      inbox.body.items.find((x: { courseId: string }) => x.courseId === id).lessonsWithoutVideo,
    ).toBe(1);
    const detail = await request(h.app).get(`/director/courses/${id}`).set(as(d)).expect(200);
    expect(detail.body.lessonsWithoutVideo).toBe(1);
  });

  it('antes de autorizar el detalle es 404; al autorizar pasa a 200 en segundos por el outbox', async () => {
    const teacher = await h.teacher('Ana Quispe');
    const director = await h.director();
    const c = await submitCourse(teacher);

    // el 404 queda en la caché del origen (negativa) y el listado vacío también
    expect((await request(h.app).get(`/courses/${c.slug}`).expect(404)).headers['x-cache']).toBe(
      'MISS',
    );
    await request(h.app).get(`/courses/${c.slug}`).expect(404).expect('X-Cache', 'HIT');
    expect((await request(h.app).get('/courses').expect(200)).body.total).toBe(0);

    await request(h.app)
      .post(`/director/submissions/${c.submissionId}/approve`)
      .set(as(director))
      .expect(200);

    const { res, ms } = await waitForDetail(c.slug, (r) => r.status === 200);
    expect(ms).toBeLessThan(5_000);
    expect(res.body).toMatchObject({
      title: 'Bases de datos relacionales',
      teacher: { name: 'Ana Quispe' },
      lessonCount: 1,
    });
    const list = await request(h.app).get('/courses').expect(200);
    expect(list.body.total).toBe(1);
    expect(list.body.items[0].slug).toBe(c.slug);
  });

  it('registra quién y cuándo autorizó y publica course.published en catalog:events', async () => {
    const teacher = await h.teacher();
    const director = await h.director();
    const c = await submitCourse(teacher);
    await request(h.app)
      .post(`/director/submissions/${c.submissionId}/approve`)
      .set(as(director))
      .expect(200);
    await waitForDetail(c.slug, (r) => r.status === 200);

    const sub = await h.db.write.submission.findUniqueOrThrow({ where: { id: c.submissionId } });
    expect(sub).toMatchObject({ status: 'approved', decidedBy: director.sub });
    expect(sub.decidedAt).not.toBeNull();
    const course = await h.db.write.course.findUniqueOrThrow({ where: { id: c.id } });
    expect(course).toMatchObject({ status: 'published' });
    expect(course.publishedAt).not.toBeNull();

    // el relé es asíncrono: se espera al evento
    let entries: Array<[string, string[]]> = [];
    for (let i = 0; i < 50 && entries.length === 0; i++) {
      entries = await h.redis.xrange('catalog:events', '-', '+');
      if (entries.length === 0) await new Promise((r) => setTimeout(r, 50));
    }
    expect(entries).toHaveLength(1);
    const f = entries[0]![1];
    const get = (k: string) => f[f.indexOf(k) + 1]!;
    expect(get('type')).toBe('course.published');
    expect(JSON.parse(get('payload'))).toMatchObject({
      courseId: c.id,
      slug: c.slug,
      teacherId: teacher.sub,
      categoryId: c.categoryId,
      modality: 'paid',
    });

    const audit = await h.db.write.auditLog.findMany({
      where: { courseId: c.id },
      orderBy: { id: 'asc' },
    });
    expect(audit.map((a) => a.action)).toEqual(
      expect.arrayContaining(['course.created', 'course.submitted', 'course.approved']),
    );
    expect(audit.find((a) => a.action === 'course.approved')).toMatchObject({
      actorId: director.sub,
    });
  });

  it('el purgador del borde recibe las URLs del detalle, de las reseñas y del listado de su categoría', async () => {
    const teacher = await h.teacher();
    const director = await h.director();
    const c = await submitCourse(teacher);
    const cat = await h.db.write.category.findUniqueOrThrow({ where: { id: c.categoryId } });
    await request(h.app)
      .post(`/director/submissions/${c.submissionId}/approve`)
      .set(as(director))
      .expect(200);
    await waitForDetail(c.slug, (r) => r.status === 200);
    for (let i = 0; i < 50 && h.purger.calls.length === 0; i++)
      await new Promise((r) => setTimeout(r, 50));
    const urls = h.purger.calls.flatMap((x) => x.urls);
    expect(urls).toEqual(
      expect.arrayContaining([
        `http://localhost:8080/api/catalog/courses/${c.slug}`,
        `http://localhost:8080/api/catalog/courses/${c.slug}/reviews`,
        'http://localhost:8080/api/catalog/courses',
        `http://localhost:8080/api/catalog/courses?category=${cat.slug}`,
      ]),
    );
  });

  it('SC-006: nadie llega al catálogo sin una decisión de la Dirección (ni docente ni estudiante autorizan)', async () => {
    const teacher = await h.teacher();
    const c = await submitCourse(teacher);
    await request(h.app)
      .post(`/director/submissions/${c.submissionId}/approve`)
      .set(as(teacher))
      .expect(403);
    await request(h.app)
      .post(`/director/submissions/${c.submissionId}/approve`)
      .set(as(await h.student()))
      .expect(403);
    await new Promise((r) => setTimeout(r, 200));
    await request(h.app).get(`/courses/${c.slug}`).expect(404);
    expect((await h.db.write.course.findUniqueOrThrow({ where: { id: c.id } })).status).toBe(
      'in_review',
    );
  });
});

// Spec 017 (FR-034, reemplaza FR-013 de la spec 002): todo cambio a un curso publicado va a su versión en borrador.
describe('cambios a un curso publicado: solo rigen al autorizar (spec 017)', () => {
  it('el borrador no se ve; tras enviarlo y autorizarlo rige el precio nuevo', async () => {
    const teacher = await h.teacher();
    const director = await h.director();
    const course = await seedPublishedCourse(h, {
      teacherId: teacher.sub,
      title: 'Curso publicado',
      priceCents: 9900,
    });
    await request(h.app).get(`/courses/${course.slug}`).expect(200); // calienta la caché

    const patched = await request(h.app)
      .patch(`/teacher/courses/${course.id}`)
      .set(as(teacher))
      .send({ version: 1, priceCents: 4900 })
      .expect(200);
    expect(patched.body).toMatchObject({ priceCents: 4900, draft: { status: 'editing' } });
    await request(h.app).post(`/teacher/courses/${course.id}/submit`).set(as(teacher)).expect(200);
    await new Promise((r) => setTimeout(r, 300));
    expect((await request(h.app).get(`/courses/${course.slug}`).expect(200)).body.priceCents).toBe(
      9900,
    );

    // el cambio aparece en la bandeja de la Dirección
    const inbox = await request(h.app).get('/director/submissions').set(as(director)).expect(200);
    expect(inbox.body.items).toEqual([
      expect.objectContaining({
        kind: 'change',
        courseTitle: 'Curso publicado',
        hasDraftChanges: true,
      }),
    ]);

    await request(h.app)
      .post(`/director/submissions/${inbox.body.items[0].id}/approve`)
      .set(as(director))
      .expect(200);
    const { res } = await waitForDetail(course.slug, (r) => r.body.priceCents === 4900);
    expect(res.body.priceCents).toBe(4900);
    expect((await request(h.app).get('/courses').expect(200)).body.items[0].priceCents).toBe(4900);
    // no se emite course.published otra vez: solo el aviso de cambio autorizado
    const events = (await h.redis.xrange('catalog:events', '-', '+')).map(([, f]) => f[1]);
    expect(events).toEqual(['course.change_approved']);
    const mine = await request(h.app)
      .get(`/teacher/courses/${course.id}`)
      .set(as(teacher))
      .expect(200);
    expect(mine.body).toMatchObject({
      priceCents: 4900,
      hasPendingChange: false,
      draft: null,
      lastChangeDecision: { status: 'approved' },
    });
  });

  it('si la Dirección lo rechaza, se conserva el precio y el docente ve el motivo', async () => {
    const teacher = await h.teacher();
    const director = await h.director();
    const course = await seedPublishedCourse(h, { teacherId: teacher.sub, priceCents: 9900 });
    await request(h.app)
      .patch(`/teacher/courses/${course.id}`)
      .set(as(teacher))
      .send({ version: 1, priceCents: 100 })
      .expect(200);
    await request(h.app).post(`/teacher/courses/${course.id}/submit`).set(as(teacher)).expect(200);
    const inbox = await request(h.app).get('/director/submissions').set(as(director)).expect(200);
    await request(h.app)
      .post(`/director/submissions/${inbox.body.items[0].id}/reject`)
      .set(as(director))
      .send({ reason: 'El precio es demasiado bajo' })
      .expect(200);
    const mine = await request(h.app)
      .get(`/teacher/courses/${course.id}`)
      .set(as(teacher))
      .expect(200);
    // El docente ve su borrador (con el precio propuesto) y el motivo; el público, el vigente.
    expect(mine.body).toMatchObject({
      priceCents: 100,
      hasPendingChange: false,
      draft: { status: 'editing', lastRejectionReason: 'El precio es demasiado bajo' },
      lastChangeDecision: { status: 'rejected', reason: 'El precio es demasiado bajo' },
    });
    expect((await request(h.app).get(`/courses/${course.slug}`).expect(200)).body.priceCents).toBe(
      9900,
    );
  });
});

describe('rechazo y nuevo envío', () => {
  it('un curso rechazado no es público; el docente ve el motivo, lo corrige, lo reenvía y al autorizarlo se publica', async () => {
    const teacher = await h.teacher();
    const director = await h.director();
    const c = await submitCourse(teacher);
    await request(h.app)
      .post(`/director/submissions/${c.submissionId}/reject`)
      .set(as(director))
      .send({ reason: 'Falta contenido práctico' })
      .expect(200);
    await request(h.app).get(`/courses/${c.slug}`).expect(404);

    const view = await request(h.app).get(`/teacher/courses/${c.id}`).set(as(teacher)).expect(200);
    expect(view.body).toMatchObject({
      status: 'rejected',
      rejectionReason: 'Falta contenido práctico',
    });

    await request(h.app)
      .patch(`/teacher/courses/${c.id}`)
      .set(as(teacher))
      .send({ version: view.body.version, description: 'Ahora con práctica' })
      .expect(200);
    await request(h.app).post(`/teacher/courses/${c.id}/submit`).set(as(teacher)).expect(200);
    const second = await h.db.write.submission.findFirstOrThrow({
      where: { courseId: c.id, status: 'pending' },
    });
    await request(h.app)
      .post(`/director/submissions/${second.id}/approve`)
      .set(as(director))
      .expect(200);
    const { res } = await waitForDetail(c.slug, (r) => r.status === 200);
    expect(res.body.description).toBe('Ahora con práctica');

    // el historial conserva las dos revisiones (FR-021)
    const history = await request(h.app)
      .get(`/director/courses/${c.id}`)
      .set(as(director))
      .expect(200);
    expect(history.body.submissions.map((s: { status: string }) => s.status)).toEqual([
      'rejected',
      'approved',
    ]);
    expect(history.body.submissions[0]).toMatchObject({
      reason: 'Falta contenido práctico',
      decidedBy: director.sub,
    });
  });
});

describe('outbox: lo pendiente se procesa cuando el relé vuelve', () => {
  it('con el relé detenido las filas esperan y el catálogo no cambia; al reiniciarlo se procesan', async () => {
    const teacher = await h.teacher();
    const director = await h.director();
    const c = await submitCourse(teacher);
    await request(h.app).get(`/courses/${c.slug}`).expect(404); // negativa en caché

    await h.container.relay.stop();
    await request(h.app)
      .post(`/director/submissions/${c.submissionId}/approve`)
      .set(as(director))
      .expect(200);
    const pending = await h.db.write.outbox.count({ where: { processedAt: null } });
    expect(pending).toBe(2); // invalidación de caché + evento
    await new Promise((r) => setTimeout(r, 300));
    await request(h.app).get(`/courses/${c.slug}`).expect(404); // sigue la respuesta cacheada: aún no se invalidó

    h.container.relay.start();
    h.container.relay.kick();
    const { ms } = await waitForDetail(c.slug, (r) => r.status === 200);
    expect(ms).toBeLessThan(5_000);
    expect(await h.db.write.outbox.count({ where: { processedAt: null } })).toBe(0);
  });
});
