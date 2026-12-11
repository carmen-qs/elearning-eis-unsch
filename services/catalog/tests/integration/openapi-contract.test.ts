import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import request from 'supertest';
import { parse } from 'yaml';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedCategory, seedPublishedCourse } from './helpers/seed.js';
import { startHarness, type Harness, type TestUser } from './helpers/harness.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
const doc: any = parse(readFileSync(new URL('../../openapi.yaml', import.meta.url), 'utf8'));
const METHODS = ['get', 'post', 'put', 'delete', 'patch'] as const;
const operations: Array<{ method: string; path: string; op: any }> = Object.entries<any>(
  doc.paths,
).flatMap(([path, item]) =>
  METHODS.filter((m) => item[m]).map((method) => ({ method, path, op: item[method] })),
);

// ajv-formats es CommonJS: bajo NodeNext la función llega en `.default`.
const addFormats = (addFormatsModule as unknown as { default: (a: unknown) => void }).default;
const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema({ $id: 'https://eis.test/openapi.json', ...doc });

const resolve = (o: any): any => {
  if (o && typeof o === 'object' && typeof o.$ref === 'string') {
    return o.$ref
      .replace(/^#\//, '')
      .split('/')
      .reduce((acc: any, k: string) => acc[k], doc);
  }
  return o;
};
const absolutize = (schema: any): any =>
  JSON.parse(
    JSON.stringify(schema).replace(/"\$ref":"#\//g, '"$ref":"https://eis.test/openapi.json#/'),
  );

/** El código HTTP está documentado y el cuerpo y las cabeceras cumplen lo declarado. */
function conforms(res: request.Response, method: string, path: string) {
  const responses = doc.paths[path]?.[method]?.responses;
  expect(responses, `${method} ${path} no existe en openapi.yaml`).toBeDefined();
  const declared = responses[String(res.status)];
  expect(
    declared,
    `${method.toUpperCase()} ${path} respondió ${res.status}, que openapi.yaml no declara: ${res.text.slice(0, 200)}`,
  ).toBeDefined();
  const response = resolve(declared);
  const schema = response.content?.['application/json']?.schema;
  if (schema) {
    const validate = ajv.compile(absolutize(schema));
    expect(
      validate(res.body),
      `${method} ${path} ${res.status}: ${JSON.stringify(validate.errors)}`,
    ).toBe(true);
  }
  for (const [name, hdr] of Object.entries<any>(response.headers ?? {})) {
    if (hdr.required) expect(res.headers[name.toLowerCase()], `cabecera ${name}`).toBeDefined();
  }
}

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
const UNKNOWN = randomUUID();

describe('openapi.yaml', () => {
  it('es OpenAPI 3.1, cada operación tiene operationId único y respuestas', () => {
    expect(doc.openapi).toMatch(/^3\.1/);
    expect(operations).toHaveLength(40);
    const ids = operations.map((o) => o.op.operationId);
    expect(new Set(ids).size).toBe(operations.length);
    for (const { op, method, path } of operations) {
      expect(Object.keys(op.responses ?? {}).length, `${method} ${path}`).toBeGreaterThan(0);
    }
  });

  it('todos los $ref apuntan a algo que existe y los esquemas compilan', () => {
    const refs = [...JSON.stringify(doc).matchAll(/"\$ref":"([^"]+)"/g)].map((m) => m[1]!);
    for (const ref of refs) expect(resolve({ $ref: ref }), ref).toBeDefined();
    for (const name of Object.keys(doc.components.schemas)) {
      expect(
        () => ajv.compile({ $ref: `https://eis.test/openapi.json#/components/schemas/${name}` }),
        name,
      ).not.toThrow();
    }
  });

  it('cada ruta registrada en Express está documentada y cada ruta documentada existe', () => {
    const registered = new Set<string>();
    const walk = (stack: any[]) => {
      for (const layer of stack) {
        if (layer.route) {
          for (const m of Object.keys(layer.route.methods)) {
            registered.add(`${m} ${String(layer.route.path).replace(/:(\w+)/g, '{$1}')}`);
          }
        } else if (layer.handle?.stack) walk(layer.handle.stack);
      }
    };
    walk((h.app as any).router.stack);
    const documented = new Set(operations.map((o) => `${o.method} ${o.path}`));
    expect(
      [...registered].filter((r) => !documented.has(r)).sort(),
      'rutas sin documentar',
    ).toEqual([]);
    expect(
      [...documented].filter((d) => !registered.has(d)).sort(),
      'rutas documentadas que no existen',
    ).toEqual([]);
    expect(registered.size).toBe(40);
  });
});

describe('las respuestas reales cumplen openapi.yaml: lectura pública', () => {
  it('health, categorías, listado, detalle y reseñas públicas', async () => {
    conforms(await request(h.app).get('/health').expect(200), 'get', '/health');
    conforms(await request(h.app).get('/categories').expect(200), 'get', '/categories');
    const free = await seedPublishedCourse(h, {
      modality: 'free_limited',
      ratings: [5, 4],
      sections: 2,
    });
    const paid = await seedPublishedCourse(h, { title: 'Curso de pago', ratings: [3] });
    for (const r of [
      await request(h.app).get('/courses').expect(200),
      await request(h.app).get('/courses?q=curso&sort=rating&pageSize=1').expect(200),
    ]) {
      conforms(r, 'get', '/courses');
    }
    expect((await request(h.app).get('/courses').expect(200)).body.items).toHaveLength(2);
    conforms(await request(h.app).get('/courses?pageSize=999').expect(400), 'get', '/courses');
    conforms(
      await request(h.app).get(`/courses/${free.slug}`).expect(200),
      'get',
      '/courses/{slug}',
    );
    conforms(
      await request(h.app).get(`/courses/${paid.slug}`).expect(200),
      'get',
      '/courses/{slug}',
    );
    conforms(
      await request(h.app).get('/courses/no-existe-123456').expect(404),
      'get',
      '/courses/{slug}',
    );
    conforms(
      await request(h.app).get(`/courses/${paid.slug}/reviews`).expect(200),
      'get',
      '/courses/{slug}/reviews',
    );
    conforms(
      await request(h.app).get(`/courses/${paid.slug}/reviews?page=0`).expect(400),
      'get',
      '/courses/{slug}/reviews',
    );
    conforms(
      await request(h.app).get('/courses/no-existe-123456/reviews').expect(404),
      'get',
      '/courses/{slug}/reviews',
    );
  });
});

describe('las respuestas reales cumplen openapi.yaml: reseñas', () => {
  it('crear, duplicar, consultar, editar y moderar', async () => {
    const c = await seedPublishedCourse(h, {});
    const s = await h.student();
    const stranger = await h.student();
    await enroll(c.id, s);
    const path = '/courses/{slug}/reviews';
    const body = { rating: 5, comment: 'Excelente' };
    conforms(
      await request(h.app).post(`/courses/${c.slug}/reviews`).send(body).expect(401),
      'post',
      path,
    );
    conforms(
      await request(h.app)
        .post(`/courses/${c.slug}/reviews`)
        .set(as(stranger))
        .send(body)
        .expect(403),
      'post',
      path,
    );
    conforms(
      await request(h.app)
        .post(`/courses/${c.slug}/reviews`)
        .set(as(s))
        .send({ rating: 9, comment: '' })
        .expect(400),
      'post',
      path,
    );
    conforms(
      await request(h.app)
        .post('/courses/no-existe-123456/reviews')
        .set(as(s))
        .send(body)
        .expect(404),
      'post',
      path,
    );
    const created = await request(h.app)
      .post(`/courses/${c.slug}/reviews`)
      .set(as(s))
      .send(body)
      .expect(201);
    conforms(created, 'post', path);
    conforms(
      await request(h.app).post(`/courses/${c.slug}/reviews`).set(as(s)).send(body).expect(409),
      'post',
      path,
    );

    const me = '/courses/{slug}/reviews/me';
    conforms(
      await request(h.app).get(`/courses/${c.slug}/reviews/me`).set(as(s)).expect(200),
      'get',
      me,
    );
    conforms(
      await request(h.app).get(`/courses/${c.slug}/reviews/me`).set(as(stranger)).expect(404),
      'get',
      me,
    );
    conforms(await request(h.app).get(`/courses/${c.slug}/reviews/me`).expect(401), 'get', me);
    conforms(
      await request(h.app)
        .patch(`/courses/${c.slug}/reviews/me`)
        .set(as(s))
        .send({ rating: 4, comment: 'Bien' })
        .expect(200),
      'patch',
      me,
    );
    conforms(
      await request(h.app)
        .patch(`/courses/${c.slug}/reviews/me`)
        .set(as(s))
        .send({ rating: 0, comment: 'x' })
        .expect(400),
      'patch',
      me,
    );
    conforms(
      await request(h.app)
        .patch(`/courses/${c.slug}/reviews/me`)
        .set(as(stranger))
        .send({ rating: 4, comment: 'x' })
        .expect(404),
      'patch',
      me,
    );

    const vis = '/reviews/{reviewId}/visibility';
    const d = await h.director();
    const url = `/reviews/${created.body.id}/visibility`;
    conforms(
      await request(h.app).put(url).set(as(s)).send({ hidden: true, reason: 'x' }).expect(403),
      'put',
      vis,
    );
    conforms(
      await request(h.app).put(url).set(as(d)).send({ hidden: true }).expect(400),
      'put',
      vis,
    );
    conforms(
      await request(h.app)
        .put(`/reviews/${UNKNOWN}/visibility`)
        .set(as(d))
        .send({ hidden: true, reason: 'x' })
        .expect(404),
      'put',
      vis,
    );
    conforms(
      await request(h.app)
        .put(url)
        .set(as(d))
        .send({ hidden: true, reason: 'Ofensiva' })
        .expect(200),
      'put',
      vis,
    );
    conforms(
      await request(h.app)
        .put(url)
        .set(as(d))
        .send({ hidden: true, reason: 'otra vez' })
        .expect(409),
      'put',
      vis,
    );
    conforms(
      await request(h.app).get(`/courses/${c.slug}/reviews/me`).set(as(s)).expect(200),
      'get',
      me,
    );
  });
});

describe('las respuestas reales cumplen openapi.yaml: docente y Dirección', () => {
  it('ciclo completo: crear, temario, enviar, retirar, autorizar, rechazar y categorías', async () => {
    const t = await h.teacher();
    const d = await h.director();
    const cat = await request(h.app)
      .post('/categories')
      .set(as(d))
      .send({ name: 'Ingeniería de Software', description: 'Diseño y pruebas' });
    conforms(cat, 'post', '/categories');
    expect(cat.status).toBe(201);
    conforms(
      await request(h.app)
        .post('/categories')
        .set(as(d))
        .send({ name: 'Ingeniería de Software' })
        .expect(409),
      'post',
      '/categories',
    );
    conforms(
      await request(h.app).post('/categories').set(as(d)).send({ name: 'x' }).expect(400),
      'post',
      '/categories',
    );
    conforms(
      await request(h.app)
        .post('/categories')
        .set(as(t))
        .send({ name: 'Otra categoría' })
        .expect(403),
      'post',
      '/categories',
    );
    conforms(
      await request(h.app).post('/categories').send({ name: 'Otra categoría' }).expect(401),
      'post',
      '/categories',
    );
    const upd = '/categories/{categoryId}';
    conforms(
      await request(h.app)
        .put(`/categories/${cat.body.id}`)
        .set(as(d))
        .send({ name: 'Ingeniería de Software II' })
        .expect(200),
      'put',
      upd,
    );
    conforms(
      await request(h.app)
        .put(`/categories/${UNKNOWN}`)
        .set(as(d))
        .send({ name: 'Inexistente aquí' })
        .expect(404),
      'put',
      upd,
    );

    // docente
    const base = '/teacher/courses';
    conforms(await request(h.app).get(base).set(as(t)).expect(200), 'get', base);
    conforms(
      await request(h.app)
        .get(base)
        .set(as(await h.student()))
        .expect(403),
      'get',
      base,
    );
    conforms(
      await request(h.app)
        .post(base)
        .set(as(t))
        .send({ title: 'Bases de datos', categoryId: cat.body.id })
        .expect(201),
      'post',
      base,
    );
    const incomplete = (await request(h.app).get(base).set(as(t)).expect(200)).body.items[0];
    conforms(
      await request(h.app).post(base).set(as(t)).send({ title: 'x' }).expect(400),
      'post',
      base,
    );
    conforms(
      await request(h.app).post(`${base}/${incomplete.id}/submit`).set(as(t)).expect(422),
      'post',
      `${base}/{courseId}/submit`,
    );

    const id = incomplete.id as string;
    const one = `${base}/{courseId}`;
    conforms(await request(h.app).get(`${base}/${id}`).set(as(t)).expect(200), 'get', one);
    conforms(await request(h.app).get(`${base}/${UNKNOWN}`).set(as(t)).expect(404), 'get', one);
    conforms(
      await request(h.app)
        .patch(`${base}/${id}`)
        .set(as(t))
        .send({
          version: incomplete.version,
          description: 'SQL desde cero',
          modality: 'paid',
          priceCents: 9900,
        })
        .expect(200),
      'patch',
      one,
    );
    conforms(
      await request(h.app)
        .patch(`${base}/${id}`)
        .set(as(t))
        .send({ version: 1, title: 'Otro título' })
        .expect(409),
      'patch',
      one,
    );
    conforms(
      await request(h.app)
        .patch(`${base}/${id}`)
        .set(as(t))
        .send({ version: 3, status: 'published' })
        .expect(400),
      'patch',
      one,
    );
    const syl = `${base}/{courseId}/syllabus`;
    const current = (await request(h.app).get(`${base}/${id}`).set(as(t)).expect(200)).body;
    conforms(
      await request(h.app)
        .put(`${base}/${id}/syllabus`)
        .set(as(t))
        .send({
          version: current.version,
          sections: [{ title: 'Intro', lessons: [{ title: 'SQL', durationSeconds: 600 }] }],
        })
        .expect(200),
      'put',
      syl,
    );
    conforms(
      await request(h.app)
        .put(`${base}/${id}/syllabus`)
        .set(as(t))
        .send({ version: 1, sections: [] })
        .expect(409),
      'put',
      syl,
    );
    conforms(
      await request(h.app)
        .put(`${base}/${id}/syllabus`)
        .set(as(t))
        .send({ sections: 'no' })
        .expect(400),
      'put',
      syl,
    );
    const sub = `${base}/{courseId}/submit`;
    const wd = `${base}/{courseId}/withdraw`;
    conforms(
      await request(h.app).post(`${base}/${id}/withdraw`).set(as(t)).expect(409),
      'post',
      wd,
    );
    conforms(await request(h.app).post(`${base}/${id}/submit`).set(as(t)).expect(200), 'post', sub);
    conforms(await request(h.app).post(`${base}/${id}/submit`).set(as(t)).expect(409), 'post', sub);
    conforms(
      await request(h.app).post(`${base}/${id}/withdraw`).set(as(t)).expect(200),
      'post',
      wd,
    );
    conforms(await request(h.app).post(`${base}/${id}/submit`).set(as(t)).expect(200), 'post', sub);

    // Dirección
    const inbox = await request(h.app).get('/director/submissions').set(as(d)).expect(200);
    conforms(inbox, 'get', '/director/submissions');
    conforms(
      await request(h.app).get('/director/submissions?status=otro').set(as(d)).expect(400),
      'get',
      '/director/submissions',
    );
    conforms(
      await request(h.app).get(`/director/courses/${id}`).set(as(d)).expect(200),
      'get',
      '/director/courses/{courseId}',
    );
    conforms(
      await request(h.app).get(`/director/courses/${UNKNOWN}`).set(as(d)).expect(404),
      'get',
      '/director/courses/{courseId}',
    );
    conforms(
      await request(h.app).get('/director/courses?q=sql').set(as(d)).expect(200),
      'get',
      '/director/courses',
    );
    conforms(
      await request(h.app).get('/director/courses?status=otro').set(as(d)).expect(400),
      'get',
      '/director/courses',
    );
    conforms(
      await request(h.app).get('/director/courses').set(as(t)).expect(403),
      'get',
      '/director/courses',
    );
    conforms(
      await request(h.app).get('/director/audit').set(as(d)).expect(200),
      'get',
      '/director/audit',
    );
    conforms(
      await request(h.app).get('/director/audit?cursor=abc').set(as(d)).expect(400),
      'get',
      '/director/audit',
    );
    conforms(
      await request(h.app).get('/director/audit').set(as(t)).expect(403),
      'get',
      '/director/audit',
    );
    // Spec 017 (US5): estado del curso
    const st = '/director/courses/{courseId}/status';
    conforms(
      await request(h.app).post(`/director/courses/${id}/status`).set(as(d)).send({}).expect(400),
      'post',
      st,
    );
    conforms(
      await request(h.app)
        .post(`/director/courses/${id}/status`)
        .set(as(d))
        .send({ action: 'publish' })
        .expect(409),
      'post',
      st,
    );
    conforms(
      await request(h.app)
        .post(`/director/courses/${UNKNOWN}/status`)
        .set(as(d))
        .send({ action: 'coming_soon' })
        .expect(404),
      'post',
      st,
    );
    conforms(
      await request(h.app)
        .post(`/director/courses/${id}/status`)
        .set(as(t))
        .send({ action: 'coming_soon' })
        .expect(403),
      'post',
      st,
    );
    // Spec 017 (US3): transferencia
    const tr = '/director/courses/{courseId}/transfer';
    const target = randomUUID();
    h.container.directorDeps.teachers = {
      profile: async (uid) =>
        uid === target ? { id: uid, name: 'Luis Huamán', role: 'teacher' } : null,
    };
    conforms(
      await request(h.app).post(`/director/courses/${id}/transfer`).set(as(d)).send({}).expect(400),
      'post',
      tr,
    );
    conforms(
      await request(h.app)
        .post(`/director/courses/${id}/transfer`)
        .set(as(d))
        .send({ teacherId: randomUUID() })
        .expect(422),
      'post',
      tr,
    );
    conforms(
      await request(h.app)
        .post(`/director/courses/${UNKNOWN}/transfer`)
        .set(as(d))
        .send({ teacherId: target })
        .expect(404),
      'post',
      tr,
    );
    conforms(
      await request(h.app)
        .post(`/director/courses/${id}/transfer`)
        .set(as(t))
        .send({ teacherId: target })
        .expect(403),
      'post',
      tr,
    );

    const subId = inbox.body.items[0].id as string;
    const rej = '/director/submissions/{submissionId}/reject';
    const app = '/director/submissions/{submissionId}/approve';
    conforms(
      await request(h.app)
        .post(`/director/submissions/${subId}/reject`)
        .set(as(d))
        .send({})
        .expect(400),
      'post',
      rej,
    );
    conforms(
      await request(h.app).post(`/director/submissions/${subId}/approve`).set(as(t)).expect(403),
      'post',
      app,
    );
    conforms(
      await request(h.app).post(`/director/submissions/${UNKNOWN}/approve`).set(as(d)).expect(404),
      'post',
      app,
    );
    conforms(
      await request(h.app)
        .post(`/director/submissions/${subId}/reject`)
        .set(as(d))
        .send({ reason: 'Falta contenido' })
        .expect(200),
      'post',
      rej,
    );
    conforms(
      await request(h.app)
        .post(`/director/submissions/${subId}/reject`)
        .set(as(d))
        .send({ reason: 'otra vez' })
        .expect(409),
      'post',
      rej,
    );
    conforms(
      await request(h.app).post(`/director/submissions/${subId}/approve`).set(as(d)).expect(409),
      'post',
      app,
    );

    // reenvío y autorización; luego un cambio sensible pendiente
    await request(h.app).post(`${base}/${id}/submit`).set(as(t)).expect(200);
    const pending = (await request(h.app).get('/director/submissions').set(as(d)).expect(200)).body
      .items[0].id as string;
    conforms(
      await request(h.app).post(`/director/submissions/${pending}/approve`).set(as(d)).expect(200),
      'post',
      app,
    );
    const live = (await request(h.app).get(`${base}/${id}`).set(as(t)).expect(200)).body;
    const patched = await request(h.app)
      .patch(`${base}/${id}`)
      .set(as(t))
      .send({ version: live.version, priceCents: 4900, title: 'Bases de datos II' })
      .expect(200);
    conforms(patched, 'patch', one);
    // Spec 017 (FR-034): el cambio queda en la versión en borrador hasta enviarlo y aprobarlo.
    expect(patched.body.draft).toMatchObject({ status: 'editing' });
    conforms(
      await request(h.app).get(`${base}/${id}/draft`).set(as(t)).expect(200),
      'get',
      '/teacher/courses/{courseId}/draft',
    );
    conforms(
      await request(h.app).post(`${base}/${id}/submit`).set(as(t)).expect(200),
      'post',
      '/teacher/courses/{courseId}/submit',
    );
    conforms(
      await request(h.app).get(`/director/courses/${id}`).set(as(d)).expect(200),
      'get',
      '/director/courses/{courseId}',
    );
    const change = await request(h.app).get('/director/submissions').set(as(d)).expect(200);
    conforms(change, 'get', '/director/submissions');
    expect(change.body.items[0]).toMatchObject({ kind: 'change', hasDraftChanges: true });
    conforms(
      await request(h.app)
        .get(`/director/submissions/${change.body.items[0].id}/diff`)
        .set(as(d))
        .expect(200),
      'get',
      '/director/submissions/{submissionId}/diff',
    );
  });

  it('un curso rechazado y uno con cambio rechazado muestran sus motivos en el esquema', async () => {
    const t = await h.teacher();
    const d = await h.director();
    const course = await seedPublishedCourse(h, { teacherId: t.sub, priceCents: 9900 });
    const patched = await request(h.app)
      .patch(`/teacher/courses/${course.id}`)
      .set(as(t))
      .send({ version: 1, priceCents: 100 })
      .expect(200);
    expect(patched.body.draft).toMatchObject({ status: 'editing' });
    await request(h.app).post(`/teacher/courses/${course.id}/submit`).set(as(t)).expect(200);
    const inbox = await request(h.app).get('/director/submissions').set(as(d)).expect(200);
    await request(h.app)
      .post(`/director/submissions/${inbox.body.items[0].id}/reject`)
      .set(as(d))
      .send({ reason: 'Muy bajo' })
      .expect(200);
    const view = await request(h.app).get(`/teacher/courses/${course.id}`).set(as(t)).expect(200);
    conforms(view, 'get', '/teacher/courses/{courseId}');
    expect(view.body.lastChangeDecision).toMatchObject({ status: 'rejected', reason: 'Muy bajo' });
    expect(view.body.draft).toMatchObject({ status: 'editing', lastRejectionReason: 'Muy bajo' });
    conforms(
      await request(h.app).delete(`/teacher/courses/${course.id}/draft`).set(as(t)).expect(204),
      'delete',
      '/teacher/courses/{courseId}/draft',
    );
    const cat = await seedCategory(h, {});
    expect(cat).toBeTruthy();
  });
});
