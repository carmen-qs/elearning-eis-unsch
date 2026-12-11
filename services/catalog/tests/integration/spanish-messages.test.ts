import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import request from 'supertest';
import { parse } from 'yaml';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedCategory, seedPublishedCourse } from './helpers/seed.js';
import { startHarness, type Harness, type TestUser } from './helpers/harness.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
const doc: any = parse(readFileSync(new URL('../../openapi.yaml', import.meta.url), 'utf8'));
const documentedCodes: string[] =
  doc.components.schemas.Error.properties.error.properties.code.examples;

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
const seen = new Map<string, { message: string; details: unknown; status: number }>();
function collect(res: request.Response, expectedStatus?: number) {
  if (expectedStatus) expect(res.status).toBe(expectedStatus);
  const e = res.body?.error;
  expect(e?.code, `sin error en ${res.status}: ${res.text}`).toBeDefined();
  seen.set(e.code, { message: e.message, details: e.details, status: res.status });
}

/** Heurística: el texto tiene tildes, ñ o palabras vacías del español y ninguna del inglés. */
const SPANISH =
  /[áéíóúñ¿¡]|\b(de|del|la|el|los|las|que|no|tu|un|una|para|por|con|ya|se|es|en|debe|solo|curso|sesión)\b/i;
const ENGLISH =
  /\b(the|is|are|must|cannot|invalid|required|forbidden|unauthorized|not found|please|you)\b/i;
const isSpanish = (t: string) => SPANISH.test(t) && !ENGLISH.test(t);

describe('FR-029, SC-011: todos los mensajes que devuelve el servicio están en español', () => {
  it('provoca cada código de error documentado y revisa su mensaje', async () => {
    const t = await h.teacher();
    const d = await h.director();
    const s = await h.student();
    const catId = await seedCategory(h, {});

    // sesión y permisos
    collect(await request(h.app).get('/teacher/courses'), 401); // UNAUTHORIZED
    collect(
      await request(h.app).get('/teacher/courses').set('Authorization', 'Bearer basura'),
      401,
    ); // TOKEN_INVALID
    collect(await request(h.app).get('/teacher/courses').set(as(s)), 403); // FORBIDDEN
    const unverified = await h.session({ role: 'teacher', ev: false });
    collect(
      await request(h.app)
        .post('/teacher/courses')
        .set(as(unverified))
        .send({ title: 'Un título válido', categoryId: catId }),
      403,
    ); // EMAIL_NOT_VERIFIED
    const noName = await h.session({ role: 'teacher', name: null });
    collect(
      await request(h.app)
        .post('/teacher/courses')
        .set(as(noName))
        .send({ title: 'Un título válido', categoryId: catId }),
      401,
    ); // TOKEN_OUTDATED

    // entrada
    collect(await request(h.app).get('/courses?pageSize=999'), 400); // VALIDATION_ERROR
    collect(
      await request(h.app)
        .post('/teacher/courses')
        .set(as(t))
        .set('Content-Type', 'application/json')
        .send('{no es json'),
      400,
    ); // INVALID_JSON
    collect(await request(h.app).get('/nada-por-aqui'), 404); // NOT_FOUND (ruta)
    collect(await request(h.app).get('/courses/no-existe-123456'), 404); // NOT_FOUND (curso)

    // flujo del docente
    const created = await request(h.app)
      .post('/teacher/courses')
      .set(as(t))
      .send({ title: 'Bases de datos', categoryId: catId })
      .expect(201);
    const id = created.body.id as string;
    collect(await request(h.app).post(`/teacher/courses/${id}/submit`).set(as(t)), 422); // COURSE_INCOMPLETE
    collect(await request(h.app).post(`/teacher/courses/${id}/withdraw`).set(as(t)), 409); // INVALID_STATE
    await request(h.app)
      .patch(`/teacher/courses/${id}`)
      .set(as(t))
      .send({ version: 1, description: 'SQL', priceCents: 5000 })
      .expect(200);
    const v = (await request(h.app).get(`/teacher/courses/${id}`).set(as(t))).body
      .version as number;
    await request(h.app)
      .put(`/teacher/courses/${id}/syllabus`)
      .set(as(t))
      .send({
        version: v,
        sections: [{ title: 'Intro', lessons: [{ title: 'SQL', durationSeconds: 60 }] }],
      })
      .expect(200);
    collect(
      await request(h.app)
        .patch(`/teacher/courses/${id}`)
        .set(as(t))
        .send({ version: 1, title: 'Versión vieja' }),
      409,
    ); // EDIT_CONFLICT
    await request(h.app).post(`/teacher/courses/${id}/submit`).set(as(t)).expect(200);
    collect(
      await request(h.app)
        .patch(`/teacher/courses/${id}`)
        .set(as(t))
        .send({ version: 99, title: 'En revisión' }),
      409,
    ); // COURSE_LOCKED

    // Dirección
    const sub = await h.db.write.submission.findFirstOrThrow({ where: { courseId: id } });
    await request(h.app).post(`/director/submissions/${sub.id}/approve`).set(as(d)).expect(200);
    collect(await request(h.app).post(`/director/submissions/${sub.id}/approve`).set(as(d)), 409); // INVALID_STATE
    collect(
      await request(h.app)
        .post('/categories')
        .set(as(d))
        .send({ name: 'Una categoría' })
        .then(async () =>
          request(h.app).post('/categories').set(as(d)).send({ name: 'Una categoría' }),
        ),
      409,
    ); // CONFLICT

    // curso publicado: borrador sin cambios, cambios en revisión, borrador en revisión y temario con inscritos
    const pub = await seedPublishedCourse(h, {
      teacherId: t.sub,
      sections: 1,
      lessonsPerSection: 2,
    });
    collect(await request(h.app).post(`/teacher/courses/${pub.id}/submit`).set(as(t)), 409); // INVALID_STATE
    await request(h.app)
      .patch(`/teacher/courses/${pub.id}`)
      .set(as(t))
      .send({ version: 1, priceCents: 100 })
      .expect(200);
    await request(h.app).post(`/teacher/courses/${pub.id}/submit`).set(as(t)).expect(200);
    collect(
      await request(h.app)
        .patch(`/teacher/courses/${pub.id}`)
        .set(as(t))
        .send({ version: 1, priceCents: 200 }),
      409,
    ); // COURSE_LOCKED
    collect(await request(h.app).delete(`/teacher/courses/${pub.id}/draft`).set(as(t)), 409); // DRAFT_IN_REVIEW
    await request(h.app).post(`/teacher/courses/${pub.id}/withdraw`).set(as(t)).expect(200);
    // un cambio de condiciones pendiente de antes de la spec 017 impide abrir un borrador
    const legacy = await seedPublishedCourse(h, { teacherId: t.sub });
    await h.db.write.submission.create({
      data: {
        courseId: legacy.id,
        kind: 'change',
        status: 'pending',
        proposed: { modality: 'paid', priceCents: 100, accessStart: null, accessEnd: null },
        submittedBy: t.sub,
      },
    });
    collect(
      await request(h.app)
        .patch(`/teacher/courses/${legacy.id}`)
        .set(as(t))
        .send({ version: 1, priceCents: 200 }),
      409,
    ); // CHANGE_ALREADY_PENDING
    await h.redis.sadd(`catalog:dev:enrolled:${pub.id}`, randomUUID());
    const view = (await request(h.app).get(`/teacher/courses/${pub.id}`).set(as(t))).body;
    collect(
      await request(h.app)
        .put(`/teacher/courses/${pub.id}/syllabus`)
        .set(as(t))
        .send({ version: view.version, sections: [] }),
      409,
    ); // SYLLABUS_HAS_ENROLLMENTS

    // reseñas
    collect(
      await request(h.app)
        .post(`/courses/${pub.slug}/reviews`)
        .set(as(s))
        .send({ rating: 5, comment: 'x' }),
      403,
    ); // NOT_ENROLLED
    await h.redis.sadd(`catalog:dev:enrolled:${pub.id}`, s.sub);
    await request(h.app)
      .post(`/courses/${pub.slug}/reviews`)
      .set(as(s))
      .send({ rating: 5, comment: 'Excelente' })
      .expect(201);
    collect(
      await request(h.app)
        .post(`/courses/${pub.slug}/reviews`)
        .set(as(s))
        .send({ rating: 5, comment: 'Otra' }),
      409,
    ); // REVIEW_EXISTS

    // el autor no decide sobre su curso
    const authorDirector = await h.session({ sub: randomUUID(), role: 'director' });
    const own = await seedPublishedCourse(h, {
      status: 'in_review',
      teacherId: authorDirector.sub,
    });
    const ownSub = await h.db.write.submission.create({
      data: {
        courseId: own.id,
        kind: 'initial',
        status: 'pending',
        submittedBy: authorDirector.sub,
      },
    });
    collect(
      await request(h.app)
        .post(`/director/submissions/${ownSub.id}/approve`)
        .set(as(authorDirector)),
      403,
    ); // FORBIDDEN (dominio)

    // dependencia caída (al final: apaga Redis)
    await h.stopRedis();
    collect(await request(h.app).get('/health'), 503); // SERVICE_UNAVAILABLE

    // 1) se provocaron todos los códigos documentados
    const missing = documentedCodes.filter((c) => !seen.has(c));
    expect(missing, 'códigos documentados que la prueba no provocó').toEqual([]);

    // 2) todos los mensajes (y los detalles por campo) están en español
    const english: string[] = [];
    for (const [code, { message, details }] of seen) {
      if (!isSpanish(message)) english.push(`${code}: ${message}`);
      if (Array.isArray(details)) {
        for (const x of details as Array<{ motivo?: string }>) {
          if (typeof x.motivo === 'string' && !isSpanish(x.motivo))
            english.push(`${code}.details: ${x.motivo}`);
        }
      }
    }
    expect(english, 'mensajes que no parecen estar en español').toEqual([]);
    expect(seen.size).toBeGreaterThanOrEqual(documentedCodes.length);
  }, 120_000);
});
