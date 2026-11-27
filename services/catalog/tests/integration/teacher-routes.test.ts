import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedCategory, seedPublishedCourse } from './helpers/seed.js';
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

const auth = (u: TestUser) => ({ Authorization: `Bearer ${u.token}` });
const api = (u: TestUser) => ({
  get: (path: string) => request(h.app).get(path).set(auth(u)),
  post: (path: string) => request(h.app).post(path).set(auth(u)),
  patch: (path: string) => request(h.app).patch(path).set(auth(u)),
  put: (path: string) => request(h.app).put(path).set(auth(u)),
});

async function createDraft(u: TestUser, over: Record<string, unknown> = {}) {
  const categoryId = (over['categoryId'] as string) ?? (await seedCategory(h, {}));
  const res = await api(u)
    .post('/teacher/courses')
    .send({
      title: 'Bases de datos relacionales',
      description: 'SQL desde cero',
      categoryId,
      modality: 'paid',
      priceCents: 9900,
      ...over,
    })
    .expect(201);
  return res.body as { id: string; slug: string; version: number };
}

const syllabus = (version: number) => ({
  version,
  sections: [
    {
      title: 'Introducción',
      lessons: [
        { title: 'Qué es SQL', durationSeconds: 600 },
        { title: 'SELECT', durationSeconds: 900 },
      ],
    },
    { title: 'Avanzado', lessons: [{ title: 'JOIN', durationSeconds: 1200 }] },
  ],
});

describe('acceso: roles, sesión, correo y nombre', () => {
  it('sin token → 401; estudiante y Dirección → 403 en todas las rutas del docente', async () => {
    const id = randomUUID();
    await request(h.app).get('/teacher/courses').expect(401);
    for (const u of [await h.student(), await h.director()]) {
      await api(u).get('/teacher/courses').expect(403);
      await api(u).post('/teacher/courses').send({}).expect(403);
      await api(u).get(`/teacher/courses/${id}`).expect(403);
      await api(u).patch(`/teacher/courses/${id}`).send({}).expect(403);
      await api(u).put(`/teacher/courses/${id}/syllabus`).send({}).expect(403);
      await api(u).post(`/teacher/courses/${id}/submit`).expect(403);
      await api(u).post(`/teacher/courses/${id}/withdraw`).expect(403);
    }
  });

  it('sin correo verificado las escrituras responden 403 EMAIL_NOT_VERIFIED (las lecturas siguen)', async () => {
    const t = await h.session({ role: 'teacher', ev: false });
    const res = await api(t)
      .post('/teacher/courses')
      .send({ title: 'Un título válido', categoryId: randomUUID() })
      .expect(403);
    expect(res.body.error.code).toBe('EMAIL_NOT_VERIFIED');
    await api(t).get('/teacher/courses').expect(200);
  });

  it('un token sin el claim name responde 401 TOKEN_OUTDATED en las escrituras', async () => {
    const t = await h.session({ role: 'teacher', name: null });
    const res = await api(t)
      .post('/teacher/courses')
      .send({ title: 'Un título válido', categoryId: randomUUID() })
      .expect(401);
    expect(res.body.error.code).toBe('TOKEN_OUTDATED');
    expect(res.body.error.message).toMatch(/sesi[oó]n/i);
    await api(t).get('/teacher/courses').expect(200);
  });

  it('las respuestas autenticadas nunca se cachean', async () => {
    const t = await h.teacher();
    const res = await api(t).get('/teacher/courses').expect(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.headers['vary']).toMatch(/Authorization/i);
  });
});

describe('aislamiento: un docente no ve ni edita los cursos de otro', () => {
  it('GET, PATCH, PUT temario, enviar y retirar de un curso ajeno responden 404 y no cambian nada', async () => {
    const a = await h.teacher('Docente A');
    const b = await h.teacher('Docente B');
    const course = await createDraft(a);
    const { id } = course;
    const before = (await h.db.write.course.findUniqueOrThrow({ where: { id } })).version;

    await api(b).get(`/teacher/courses/${id}`).expect(404);
    await api(b)
      .patch(`/teacher/courses/${id}`)
      .send({ version: 1, title: 'Robado por B' })
      .expect(404);
    await api(b).put(`/teacher/courses/${id}/syllabus`).send(syllabus(1)).expect(404);
    await api(b).post(`/teacher/courses/${id}/submit`).expect(404);
    await api(b).post(`/teacher/courses/${id}/withdraw`).expect(404);

    const row = await h.db.write.course.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({
      title: 'Bases de datos relacionales',
      version: before,
      status: 'draft',
      teacherId: a.sub,
    });
    // y el 404 es idéntico al de un curso inexistente
    const missing = await api(b).get(`/teacher/courses/${randomUUID()}`).expect(404);
    const foreign = await api(b).get(`/teacher/courses/${id}`).expect(404);
    expect(foreign.body.error).toEqual(missing.body.error);
  });

  it('"mis cursos" solo trae los propios', async () => {
    const a = await h.teacher();
    const b = await h.teacher();
    await createDraft(a, { title: 'Curso de A uno' });
    await createDraft(a, { title: 'Curso de A dos' });
    await createDraft(b, { title: 'Curso de B uno' });
    const mine = await api(a).get('/teacher/courses').expect(200);
    expect(mine.body.items.map((c: { title: string }) => c.title).sort()).toEqual([
      'Curso de A dos',
      'Curso de A uno',
    ]);
    expect(JSON.stringify(mine.body)).not.toMatch(/Curso de B/);
  });

  it('el docente del curso sale del token: un teacherId en el cuerpo se rechaza', async () => {
    const a = await h.teacher();
    const res = await api(a)
      .post('/teacher/courses')
      .send({
        title: 'Un título válido',
        categoryId: await seedCategory(h, {}),
        teacherId: randomUUID(),
      })
      .expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('flujo del docente: crear, editar, temario, enviar y retirar (US2)', () => {
  it('crea un borrador con el nombre del token y no aparece en el catálogo público', async () => {
    const t = await h.teacher('Ana Quispe');
    const c = await createDraft(t);
    const detail = await api(t).get(`/teacher/courses/${c.id}`).expect(200);
    expect(detail.body).toMatchObject({
      status: 'draft',
      version: 1,
      teacher: { id: t.sub, name: 'Ana Quispe' },
      priceCents: 9900,
    });
    await request(h.app).get(`/courses/${c.slug}`).expect(404);
    expect((await request(h.app).get('/courses').expect(200)).body.total).toBe(0);
  });

  it('crear, temario (3 clases), enviar → en revisión; editar entonces da 409 COURSE_LOCKED; retirar vuelve a borrador', async () => {
    const t = await h.teacher();
    const c = await createDraft(t);
    const withSyllabus = await api(t)
      .put(`/teacher/courses/${c.id}/syllabus`)
      .send(syllabus(1))
      .expect(200);
    expect(withSyllabus.body).toMatchObject({ version: 2, durationSeconds: 2700 });
    expect(withSyllabus.body.sections.map((s: { title: string }) => s.title)).toEqual([
      'Introducción',
      'Avanzado',
    ]);

    const submitted = await api(t).post(`/teacher/courses/${c.id}/submit`).expect(200);
    expect(submitted.body.status).toBe('in_review');
    await request(h.app).get(`/courses/${c.slug}`).expect(404); // aún no es público

    const locked = await api(t)
      .patch(`/teacher/courses/${c.id}`)
      .send({ version: submitted.body.version, title: 'No se puede ahora' })
      .expect(409);
    expect(locked.body.error.code).toBe('COURSE_LOCKED');
    await api(t)
      .put(`/teacher/courses/${c.id}/syllabus`)
      .send(syllabus(submitted.body.version))
      .expect(409);

    const back = await api(t).post(`/teacher/courses/${c.id}/withdraw`).expect(200);
    expect(back.body.status).toBe('draft');
    await api(t)
      .patch(`/teacher/courses/${c.id}`)
      .send({ version: back.body.version, title: 'Ahora sí se puede' })
      .expect(200);
    expect(
      (await h.db.write.submission.findFirstOrThrow({ where: { courseId: c.id } })).status,
    ).toBe('withdrawn');
  });

  it('un curso incompleto no se envía: 422 con la lista de lo que falta en español', async () => {
    const t = await h.teacher();
    const c = await createDraft(t, { description: undefined, priceCents: undefined });
    const res = await api(t).post(`/teacher/courses/${c.id}/submit`).expect(422);
    expect(res.body.error.code).toBe('COURSE_INCOMPLETE');
    expect(res.body.error.details.map((d: { campo: string }) => d.campo).sort()).toEqual([
      'description',
      'priceCents',
      'sections',
    ]);
    expect(JSON.stringify(res.body.error.details)).toMatch(/Falta la descripción/);
    expect((await h.db.write.course.findUniqueOrThrow({ where: { id: c.id } })).status).toBe(
      'draft',
    );
  });

  it('un curso rechazado muestra el motivo, se corrige y se vuelve a enviar', async () => {
    const t = await h.teacher();
    const seeded = await seedPublishedCourse(h, {
      teacherId: t.sub,
      status: 'rejected',
      title: 'Curso rechazado',
    });
    await h.db.write.course.update({
      where: { id: seeded.id },
      data: { rejectionReason: 'Falta contenido práctico' },
    });
    const view = await api(t).get(`/teacher/courses/${seeded.id}`).expect(200);
    expect(view.body).toMatchObject({
      status: 'rejected',
      rejectionReason: 'Falta contenido práctico',
    });
    await api(t)
      .patch(`/teacher/courses/${seeded.id}`)
      .send({ version: 1, description: 'Ahora con práctica' })
      .expect(200);
    const again = await api(t).post(`/teacher/courses/${seeded.id}/submit`).expect(200);
    expect(again.body).toMatchObject({ status: 'in_review', rejectionReason: null });
  });

  it('"mis cursos": filtro por estado y paginación con cursor', async () => {
    const t = await h.teacher();
    for (let i = 0; i < 5; i++)
      await seedPublishedCourse(h, {
        teacherId: t.sub,
        status: i < 4 ? 'draft' : 'published',
        title: `Mío ${i}`,
      });
    expect(
      (await api(t).get('/teacher/courses?status=published').expect(200)).body.items,
    ).toHaveLength(1);
    const p1 = await api(t).get('/teacher/courses?status=draft&limit=3').expect(200);
    expect(p1.body.items).toHaveLength(3);
    const p2 = await api(t)
      .get(`/teacher/courses?status=draft&limit=3&cursor=${encodeURIComponent(p1.body.nextCursor)}`)
      .expect(200);
    expect(p2.body.items).toHaveLength(1);
    expect(p2.body.nextCursor).toBeNull();
    await api(t).get('/teacher/courses?cursor=basura').expect(400);
  });
});

describe('validación y concurrencia', () => {
  it('SC-006: un status (o cualquier campo no previsto) en el cuerpo se rechaza: el docente no publica su curso', async () => {
    const t = await h.teacher();
    const c = await createDraft(t);
    const res = await api(t)
      .patch(`/teacher/courses/${c.id}`)
      .send({ version: 1, status: 'published' })
      .expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(JSON.stringify(res.body.error.details)).toMatch(/status/);
    await api(t)
      .post('/teacher/courses')
      .send({
        title: 'Un título válido',
        categoryId: await seedCategory(h, {}),
        status: 'published',
      })
      .expect(400);
    expect((await h.db.write.course.findUniqueOrThrow({ where: { id: c.id } })).status).toBe(
      'draft',
    );
    await request(h.app).get(`/courses/${c.slug}`).expect(404);
  });

  it.each([
    ['título corto', { title: 'abc' }],
    ['precio cero', { priceCents: 0 }],
    ['porcentaje 101', { minProgressPct: 101 }],
    ['categoría que no es uuid', { categoryId: 'no-es-uuid' }],
    ['modalidad desconocida', { modality: 'gratis' }],
    ['fecha inválida', { accessStart: 'mañana' }],
  ])('crear con %s → 400 en español', async (_n, over) => {
    const t = await h.teacher();
    const res = await api(t)
      .post('/teacher/courses')
      .send({ title: 'Un título válido', categoryId: await seedCategory(h, {}), ...over })
      .expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(JSON.stringify(res.body)).not.toMatch(/Invalid|expected|received/);
  });

  it('una categoría inexistente → 400 por campo; una ventana invertida → 400', async () => {
    const t = await h.teacher();
    const bad = await api(t)
      .post('/teacher/courses')
      .send({ title: 'Un título válido', categoryId: randomUUID() })
      .expect(400);
    expect(JSON.stringify(bad.body.error.details)).toMatch(/categoryId/);
    await api(t)
      .post('/teacher/courses')
      .send({
        title: 'Un título válido',
        categoryId: await seedCategory(h, {}),
        modality: 'free_limited',
        accessStart: '2026-12-31T00:00:00Z',
        accessEnd: '2026-12-01T00:00:00Z',
        minProgressPct: 80,
      })
      .expect(400);
  });

  it('un PATCH sin campos, sin versión o con una versión vieja: 400 y 409 EDIT_CONFLICT', async () => {
    const t = await h.teacher();
    const c = await createDraft(t);
    await api(t).patch(`/teacher/courses/${c.id}`).send({ version: 1 }).expect(400);
    await api(t).patch(`/teacher/courses/${c.id}`).send({ title: 'Sin versión aquí' }).expect(400);
    await api(t)
      .patch(`/teacher/courses/${c.id}`)
      .send({ version: 1, title: 'Primera edición' })
      .expect(200);
    const stale = await api(t)
      .patch(`/teacher/courses/${c.id}`)
      .send({ version: 1, title: 'Segunda con versión vieja' })
      .expect(409);
    expect(stale.body.error.code).toBe('EDIT_CONFLICT');
    expect((await h.db.write.course.findUniqueOrThrow({ where: { id: c.id } })).title).toBe(
      'Primera edición',
    );
  });

  it('un id que no es uuid → 400', async () => {
    const t = await h.teacher();
    await api(t).get('/teacher/courses/no-es-uuid').expect(400);
  });

  it('un temario con un id ajeno al curso → 400', async () => {
    const t = await h.teacher();
    const c = await createDraft(t);
    const res = await api(t)
      .put(`/teacher/courses/${c.id}/syllabus`)
      .send({ version: 1, sections: [{ id: randomUUID(), title: 'Sección ajena', lessons: [] }] })
      .expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('curso publicado: opción B (FR-013)', () => {
  it('el título cambia de inmediato en el catálogo y el precio queda pendiente (el público conserva el vigente)', async () => {
    const t = await h.teacher();
    const course = await seedPublishedCourse(h, {
      teacherId: t.sub,
      title: 'Título viejo',
      priceCents: 9900,
      teacherName: 't',
    });

    // el detalle público queda en la caché del origen
    const warm = await request(h.app).get(`/courses/${course.slug}`).expect(200);
    expect(warm.headers['x-cache']).toBe('MISS');
    await request(h.app).get(`/courses/${course.slug}`).expect(200).expect('X-Cache', 'HIT');

    const res = await api(t)
      .patch(`/teacher/courses/${course.id}`)
      .send({ version: 1, title: 'Título nuevo', priceCents: 4900 })
      .expect(200);
    expect(res.body).toMatchObject({
      title: 'Título nuevo',
      priceCents: 9900,
      status: 'published',
      hasPendingChange: true,
    });
    expect(res.body.pendingChange.proposed).toMatchObject({ modality: 'paid', priceCents: 4900 });

    // el relé del outbox invalida lo que cambió (el precio pendiente no invalida nada por sí solo)
    await h.container.relay.runOnce();
    const fresh = await request(h.app).get(`/courses/${course.slug}`).expect(200);
    expect(fresh.headers['x-cache']).toBe('MISS');
    expect(fresh.body).toMatchObject({ title: 'Título nuevo', priceCents: 9900 });
    const list = await request(h.app).get('/courses').expect(200);
    expect(list.body.items[0]).toMatchObject({ title: 'Título nuevo', priceCents: 9900 });

    // el docente ve el cambio pendiente y no puede proponer otro
    const mine = await api(t).get(`/teacher/courses/${course.id}`).expect(200);
    expect(mine.body).toMatchObject({ hasPendingChange: true, priceCents: 9900 });
    const second = await api(t)
      .patch(`/teacher/courses/${course.id}`)
      .send({ version: mine.body.version, priceCents: 3000 })
      .expect(409);
    expect(second.body.error.code).toBe('CHANGE_ALREADY_PENDING');
  });

  it('el docente puede retirar el cambio pendiente y el curso conserva sus valores', async () => {
    const t = await h.teacher();
    const course = await seedPublishedCourse(h, { teacherId: t.sub, priceCents: 9900 });
    await api(t)
      .patch(`/teacher/courses/${course.id}`)
      .send({ version: 1, priceCents: 100 })
      .expect(200);
    const back = await api(t).post(`/teacher/courses/${course.id}/withdraw`).expect(200);
    expect(back.body).toMatchObject({
      status: 'published',
      hasPendingChange: false,
      priceCents: 9900,
    });
  });

  it('tras rechazar el cambio, el docente ve el motivo en lastChangeDecision', async () => {
    const t = await h.teacher();
    const course = await seedPublishedCourse(h, { teacherId: t.sub, priceCents: 9900 });
    const patched = await api(t)
      .patch(`/teacher/courses/${course.id}`)
      .send({ version: 1, priceCents: 100 })
      .expect(200);
    await h.db.write.submission.update({
      where: { id: patched.body.pendingChange.submissionId },
      data: {
        status: 'rejected',
        decidedBy: randomUUID(),
        decidedAt: new Date(),
        reason: 'El precio es demasiado bajo',
      },
    });
    const view = await api(t).get(`/teacher/courses/${course.id}`).expect(200);
    expect(view.body).toMatchObject({
      priceCents: 9900,
      hasPendingChange: false,
      pendingChange: null,
    });
    expect(view.body.lastChangeDecision).toMatchObject({
      status: 'rejected',
      reason: 'El precio es demasiado bajo',
    });
  });

  it('el temario de un curso publicado se ve de inmediato y no se pueden borrar clases si hay inscritos', async () => {
    const t = await h.teacher();
    const course = await seedPublishedCourse(h, {
      teacherId: t.sub,
      sections: 1,
      lessonsPerSection: 2,
    });
    const view = (await api(t).get(`/teacher/courses/${course.id}`).expect(200)).body;
    const sec = view.sections[0];
    await h.redis.sadd(`catalog:dev:enrolled:${course.id}`, randomUUID());

    const removing = {
      version: view.version,
      sections: [
        {
          id: sec.id,
          title: sec.title,
          lessons: [{ id: sec.lessons[0].id, title: 'Única', durationSeconds: 600 }],
        },
      ],
    };
    const blocked = await api(t)
      .put(`/teacher/courses/${course.id}/syllabus`)
      .send(removing)
      .expect(409);
    expect(blocked.body.error.code).toBe('SYLLABUS_HAS_ENROLLMENTS');

    const adding = {
      version: view.version,
      sections: [
        {
          id: sec.id,
          title: sec.title,
          lessons: [
            ...sec.lessons.map((l: { id: string; title: string; durationSeconds: number }) => ({
              id: l.id,
              title: l.title,
              durationSeconds: l.durationSeconds,
            })),
            { title: 'Clase nueva', durationSeconds: 300 },
          ],
        },
      ],
    };
    await api(t).put(`/teacher/courses/${course.id}/syllabus`).send(adding).expect(200);
    await h.container.relay.runOnce();
    const detail = await request(h.app).get(`/courses/${course.slug}`).expect(200);
    expect(detail.body.sections[0].lessons).toHaveLength(3);
  });
});
