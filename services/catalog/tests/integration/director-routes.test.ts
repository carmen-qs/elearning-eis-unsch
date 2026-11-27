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

const as = (u: TestUser) => ({ Authorization: `Bearer ${u.token}` });

/** Un curso en revisión con su envío pendiente, sembrado por SQL. */
async function inReview(over: { teacherId?: string; title?: string; submittedAt?: Date } = {}) {
  const course = await seedPublishedCourse(h, {
    status: 'in_review',
    title: over.title ?? 'Curso en revisión',
    ...(over.teacherId ? { teacherId: over.teacherId } : {}),
  });
  const submission = await h.db.write.submission.create({
    data: {
      courseId: course.id,
      kind: 'initial',
      status: 'pending',
      submittedBy: over.teacherId ?? randomUUID(),
      submittedAt: over.submittedAt ?? new Date(),
    },
  });
  return { ...course, submissionId: submission.id };
}

describe('acceso a las rutas de la Dirección', () => {
  it('sin token → 401; docente y estudiante → 403 en todas, incluido el autor del curso', async () => {
    const teacher = await h.teacher();
    const c = await inReview({ teacherId: teacher.sub });
    const routes: Array<[string, string, object?]> = [
      ['get', '/director/submissions'],
      ['get', `/director/courses/${c.id}`],
      ['post', `/director/submissions/${c.submissionId}/approve`],
      ['post', `/director/submissions/${c.submissionId}/reject`, { reason: 'x' }],
      ['post', '/categories', { name: 'Nueva categoría' }],
      ['put', `/categories/${randomUUID()}`, { name: 'Otra categoría' }],
    ];
    const send = (method: string, path: string, body?: object, user?: TestUser) => {
      let r = (request(h.app) as unknown as Record<string, (p: string) => request.Test>)[method]!(
        path,
      );
      if (user) r = r.set(as(user));
      return body ? r.send(body) : r;
    };
    for (const [method, path, body] of routes) {
      await send(method, path, body).expect(401);
      for (const u of [teacher, await h.student()]) await send(method, path, body, u).expect(403);
    }
    const row = await h.db.write.submission.findUniqueOrThrow({ where: { id: c.submissionId } });
    expect(row.status).toBe('pending');
  });

  it('sin correo verificado las escrituras responden 403 EMAIL_NOT_VERIFIED', async () => {
    const d = await h.session({ role: 'director', ev: false });
    const c = await inReview();
    const res = await request(h.app)
      .post(`/director/submissions/${c.submissionId}/approve`)
      .set(as(d))
      .expect(403);
    expect(res.body.error.code).toBe('EMAIL_NOT_VERIFIED');
    await request(h.app).get('/director/submissions').set(as(d)).expect(200);
  });

  it('las respuestas nunca se cachean', async () => {
    const res = await request(h.app)
      .get('/director/submissions')
      .set(as(await h.director()))
      .expect(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
  });
});

describe('el autor no puede autorizar su propio curso (FR-017)', () => {
  it('una cuenta con rol de Dirección que es la autora del curso recibe 403 al autorizar o rechazar', async () => {
    const authorId = randomUUID();
    const c = await inReview({ teacherId: authorId });
    // la cuenta ya no es docente (cambió de rol) pero sigue siendo la autora del curso
    const director = await h.session({ sub: authorId, role: 'director' });
    const approve = await request(h.app)
      .post(`/director/submissions/${c.submissionId}/approve`)
      .set(as(director))
      .expect(403);
    expect(approve.body.error.code).toBe('FORBIDDEN');
    await request(h.app)
      .post(`/director/submissions/${c.submissionId}/reject`)
      .set(as(director))
      .send({ reason: 'Quiero rechazarlo' })
      .expect(403);
    expect((await h.db.write.course.findUniqueOrThrow({ where: { id: c.id } })).status).toBe(
      'in_review',
    );
    expect(
      (await h.db.write.submission.findUniqueOrThrow({ where: { id: c.submissionId } })).status,
    ).toBe('pending');
  });
});

describe('bandeja de revisión (FR-018)', () => {
  it('lista solo lo pendiente, los más antiguos primero, con docente y fecha de envío; filtra y pagina', async () => {
    const now = Date.now();
    await inReview({ title: 'Reciente', submittedAt: new Date(now - 60_000) });
    await inReview({ title: 'Antiguo', submittedAt: new Date(now - 3_600_000) });
    await inReview({ title: 'Medio', submittedAt: new Date(now - 600_000) });
    const approved = await seedPublishedCourse(h, { title: 'Ya autorizado' });
    await h.db.write.submission.create({
      data: {
        courseId: approved.id,
        kind: 'initial',
        status: 'approved',
        submittedBy: randomUUID(),
        decidedAt: new Date(),
      },
    });
    const d = await h.director();

    const all = await request(h.app).get('/director/submissions').set(as(d)).expect(200);
    expect(all.body.items.map((s: { courseTitle: string }) => s.courseTitle)).toEqual([
      'Antiguo',
      'Medio',
      'Reciente',
    ]);
    expect(all.body.items[0]).toMatchObject({
      status: 'pending',
      kind: 'initial',
      teacherName: expect.any(String),
      submittedAt: expect.any(String),
    });

    const p1 = await request(h.app).get('/director/submissions?limit=2').set(as(d)).expect(200);
    expect(p1.body.items).toHaveLength(2);
    const p2 = await request(h.app)
      .get(`/director/submissions?limit=2&cursor=${encodeURIComponent(p1.body.nextCursor)}`)
      .set(as(d))
      .expect(200);
    expect(p2.body.items.map((s: { courseTitle: string }) => s.courseTitle)).toEqual(['Reciente']);
    expect(p2.body.nextCursor).toBeNull();

    const done = await request(h.app)
      .get('/director/submissions?status=approved')
      .set(as(d))
      .expect(200);
    expect(done.body.items.map((s: { courseTitle: string }) => s.courseTitle)).toEqual([
      'Ya autorizado',
    ]);
    await request(h.app).get('/director/submissions?status=otro').set(as(d)).expect(400);
    await request(h.app).get('/director/submissions?cursor=basura').set(as(d)).expect(400);
  });

  it('GET /director/courses/{id}: cualquier curso con temario completo e historial de revisiones', async () => {
    const d = await h.director();
    const c = await inReview({ title: 'Curso para examinar' });
    const view = await request(h.app).get(`/director/courses/${c.id}`).set(as(d)).expect(200);
    expect(view.body).toMatchObject({ title: 'Curso para examinar', status: 'in_review' });
    expect(view.body.sections.length).toBeGreaterThan(0);
    expect(view.body.submissions).toEqual([
      expect.objectContaining({ status: 'pending', kind: 'initial' }),
    ]);
    await request(h.app).get(`/director/courses/${randomUUID()}`).set(as(d)).expect(404);
    await request(h.app).get('/director/courses/no-es-uuid').set(as(d)).expect(400);
  });
});

describe('autorizar y rechazar (FR-019, FR-020)', () => {
  it('autorizar publica; hacerlo otra vez → 409 INVALID_STATE; rechazarlo después → 409', async () => {
    const d = await h.director();
    const c = await inReview();
    const ok = await request(h.app)
      .post(`/director/submissions/${c.submissionId}/approve`)
      .set(as(d))
      .expect(200);
    expect(ok.body).toMatchObject({ status: 'approved', decidedBy: d.sub, courseId: c.id });
    expect((await h.db.write.course.findUniqueOrThrow({ where: { id: c.id } })).status).toBe(
      'published',
    );
    const again = await request(h.app)
      .post(`/director/submissions/${c.submissionId}/approve`)
      .set(as(d))
      .expect(409);
    expect(again.body.error.code).toBe('INVALID_STATE');
    await request(h.app)
      .post(`/director/submissions/${c.submissionId}/reject`)
      .set(as(d))
      .send({ reason: 'tarde' })
      .expect(409);
  });

  it('rechazar exige un motivo: sin motivo, vacío o solo espacios → 400; con motivo → rechazado', async () => {
    const d = await h.director();
    const c = await inReview();
    for (const body of [{}, { reason: '' }, { reason: '   ' }]) {
      const res = await request(h.app)
        .post(`/director/submissions/${c.submissionId}/reject`)
        .set(as(d))
        .send(body)
        .expect(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    expect(
      (await h.db.write.submission.findUniqueOrThrow({ where: { id: c.submissionId } })).status,
    ).toBe('pending');
    const ok = await request(h.app)
      .post(`/director/submissions/${c.submissionId}/reject`)
      .set(as(d))
      .send({ reason: 'Falta contenido' })
      .expect(200);
    expect(ok.body).toMatchObject({ status: 'rejected', reason: 'Falta contenido' });
    expect(await h.db.write.course.findUniqueOrThrow({ where: { id: c.id } })).toMatchObject({
      status: 'rejected',
      rejectionReason: 'Falta contenido',
    });
    await request(h.app)
      .post(`/director/submissions/${c.submissionId}/reject`)
      .set(as(d))
      .send({ reason: 'otra vez' })
      .expect(409);
  });

  it('un envío inexistente → 404 y un id que no es uuid → 400', async () => {
    const d = await h.director();
    await request(h.app)
      .post(`/director/submissions/${randomUUID()}/approve`)
      .set(as(d))
      .expect(404);
    await request(h.app).post('/director/submissions/no-es-uuid/approve').set(as(d)).expect(400);
  });

  it('un curso que no está en revisión (borrador, publicado o rechazado) no se puede autorizar', async () => {
    const d = await h.director();
    for (const status of ['draft', 'published', 'rejected'] as const) {
      const course = await seedPublishedCourse(h, { status });
      const sub = await h.db.write.submission.create({
        data: {
          courseId: course.id,
          kind: 'initial',
          status: 'pending',
          submittedBy: randomUUID(),
        },
      });
      const res = await request(h.app)
        .post(`/director/submissions/${sub.id}/approve`)
        .set(as(d))
        .expect(409);
      expect(res.body.error.code).toBe('INVALID_STATE');
    }
  });
});

describe('categorías (administradas por la Dirección)', () => {
  it('crear → 201 con identificador derivado; repetir el nombre → 409; validaciones → 400', async () => {
    const d = await h.director();
    const ok = await request(h.app)
      .post('/categories')
      .set(as(d))
      .send({ name: 'Ingeniería de Software', description: 'Requisitos y diseño' })
      .expect(201);
    expect(ok.body).toMatchObject({
      slug: 'ingenieria-de-software',
      name: 'Ingeniería de Software',
      description: 'Requisitos y diseño',
    });
    const dup = await request(h.app)
      .post('/categories')
      .set(as(d))
      .send({ name: 'Ingeniería de Software' })
      .expect(409);
    expect(dup.body.error.code).toBe('CONFLICT');
    await request(h.app).post('/categories').set(as(d)).send({ name: 'x' }).expect(400);
    await request(h.app).post('/categories').set(as(d)).send({ name: '¿¿??' }).expect(400);
    await request(h.app)
      .post('/categories')
      .set(as(d))
      .send({ name: 'Válida', slug: 'forzado' })
      .expect(400);
    expect(await h.db.write.category.count()).toBe(1);
  });

  it('renombrar conserva el identificador; una categoría inexistente → 404; un nombre ya usado → 409', async () => {
    const d = await h.director();
    const id = await seedCategory(h, { name: 'Redes', slug: 'redes' });
    await seedCategory(h, { name: 'Seguridad', slug: 'seguridad' });
    const ok = await request(h.app)
      .put(`/categories/${id}`)
      .set(as(d))
      .send({ name: 'Redes y Comunicaciones' })
      .expect(200);
    expect(ok.body).toMatchObject({ id, slug: 'redes', name: 'Redes y Comunicaciones' });
    await request(h.app)
      .put(`/categories/${randomUUID()}`)
      .set(as(d))
      .send({ name: 'No existe' })
      .expect(404);
    await request(h.app)
      .put(`/categories/${id}`)
      .set(as(d))
      .send({ name: 'Seguridad' })
      .expect(409);
  });

  it('los cambios llegan a la lista pública por el outbox', async () => {
    const d = await h.director();
    h.container.relay.start();
    try {
      expect((await request(h.app).get('/categories').expect(200)).body.items).toEqual([]);
      await request(h.app)
        .post('/categories')
        .set(as(d))
        .send({ name: 'Sistemas Operativos' })
        .expect(201);
      let names: string[] = [];
      for (let i = 0; i < 100 && names.length === 0; i++) {
        names = (await request(h.app).get('/categories')).body.items.map(
          (c: { name: string }) => c.name,
        );
        if (names.length === 0) await new Promise((r) => setTimeout(r, 50));
      }
      expect(names).toEqual(['Sistemas Operativos']);
    } finally {
      await h.container.relay.stop();
    }
  });
});
