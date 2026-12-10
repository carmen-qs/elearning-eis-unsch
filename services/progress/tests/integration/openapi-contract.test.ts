import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import request from 'supertest';
import { parse } from 'yaml';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PurchaseEventsConsumer } from '../../src/infrastructure/prisma/purchase-events-consumer.js';
import { startHarness, type Harness, type TestUser } from './helpers/harness.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
const doc: any = parse(readFileSync(new URL('../../openapi.yaml', import.meta.url), 'utf8'));
const METHODS = ['get', 'post', 'put', 'delete', 'patch'] as const;
const operations: Array<{ method: string; path: string; op: any }> = Object.entries<any>(
  doc.paths,
).flatMap(([path, item]) =>
  METHODS.filter((m) => item[m]).map((method) => ({ method, path, op: item[method] })),
);
const documentedCodes: string[] =
  doc.components.schemas.Error.properties.error.properties.code.examples;

const addFormats = (addFormatsModule as unknown as { default: (a: unknown) => void }).default;
const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema({ $id: 'https://eis.test/openapi.json', ...doc });

const resolve = (o: any): any =>
  o && typeof o === 'object' && typeof o.$ref === 'string'
    ? o.$ref
        .replace(/^#\//, '')
        .split('/')
        .reduce((acc: any, k: string) => acc[k], doc)
    : o;
const absolutize = (schema: any): any =>
  JSON.parse(
    JSON.stringify(schema).replace(/"\$ref":"#\//g, '"$ref":"https://eis.test/openapi.json#/'),
  );

function conforms(res: request.Response, method: string, path: string) {
  const responses = doc.paths[path]?.[method]?.responses;
  expect(responses, `${method} ${path} no existe en openapi.yaml`).toBeDefined();
  const declared = responses[String(res.status)];
  expect(
    declared,
    `${method.toUpperCase()} ${path} respondió ${res.status}, no declarado: ${res.text.slice(0, 200)}`,
  ).toBeDefined();
  const schema = resolve(declared).content?.['application/json']?.schema;
  if (schema) {
    const validate = ajv.compile(absolutize(schema));
    expect(
      validate(res.body),
      `${method} ${path} ${res.status}: ${JSON.stringify(validate.errors)}`,
    ).toBe(true);
  }
}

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

describe('openapi.yaml', () => {
  it('es OpenAPI 3.1, operationId únicos, $ref válidos y esquemas compilables', () => {
    expect(doc.openapi).toMatch(/^3\.1/);
    const ids = operations.map((o) => o.op.operationId);
    expect(new Set(ids).size).toBe(operations.length);
    const refs = [...JSON.stringify(doc).matchAll(/"\$ref":"([^"]+)"/g)].map((m) => m[1]!);
    for (const ref of refs) expect(resolve({ $ref: ref }), ref).toBeDefined();
    for (const name of Object.keys(doc.components.schemas)) {
      expect(
        () => ajv.compile({ $ref: `https://eis.test/openapi.json#/components/schemas/${name}` }),
        name,
      ).not.toThrow();
    }
  });

  it('cada ruta de Express está documentada y viceversa', () => {
    const registered = new Set<string>();
    const walk = (stack: any[]) => {
      for (const layer of stack) {
        if (layer.route) {
          for (const m of Object.keys(layer.route.methods))
            registered.add(`${m} ${String(layer.route.path).replace(/:(\w+)/g, '{$1}')}`);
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
      'documentadas que no existen',
    ).toEqual([]);
  });
});

describe('las respuestas reales cumplen openapi.yaml', () => {
  it('reproducción, latido y progreso', async () => {
    conforms(await request(h.app).get('/health'), 'get', '/health');
    const course = h.outlines.add();
    const s = await h.student();
    const lesson = course.lessons[0]!;
    conforms(
      await request(h.app)
        .post(`/playback/courses/${course.courseId}/lessons/${lesson.id}`)
        .set(as(s)),
      'post',
      '/playback/courses/{courseId}/lessons/{lessonId}',
    ); // 403
    await enroll(s, course.courseId);
    conforms(
      await request(h.app)
        .post(`/playback/courses/${course.courseId}/lessons/${lesson.id}`)
        .set(as(s)),
      'post',
      '/playback/courses/{courseId}/lessons/{lessonId}',
    ); // 200
    conforms(
      await request(h.app)
        .post('/progress/heartbeat')
        .set(as(s))
        .send({ courseId: course.courseId, lessonId: lesson.id, positionSeconds: 100 }),
      'post',
      '/progress/heartbeat',
    ); // 204
    conforms(
      await request(h.app).post('/progress/heartbeat').set(as(s)).send({}),
      'post',
      '/progress/heartbeat',
    ); // 400
    conforms(
      await request(h.app).get(`/progress/courses/${course.courseId}`).set(as(s)),
      'get',
      '/progress/courses/{courseId}',
    );
  });
});

/** Heurística: tildes, ñ o palabras vacías del español, y ninguna palabra típica del inglés. */
const SPANISH =
  /[áéíóúñ¿¡]|\b(de|del|la|el|los|las|que|no|tu|un|una|para|por|con|ya|se|es|en|debe|solo|curso|sesión|clase)\b/i;
const ENGLISH =
  /\b(the|is|are|must|cannot|invalid|required|forbidden|unauthorized|not found|please|you)\b/i;
const isSpanish = (t: string) => SPANISH.test(t) && !ENGLISH.test(t);

describe('todos los errores están en español', () => {
  it('provoca cada código documentado y revisa su mensaje', async () => {
    const seen = new Map<string, string>();
    const collect = (res: request.Response, status: number) => {
      expect(res.status, res.text).toBe(status);
      seen.set(res.body.error.code, res.body.error.message);
    };
    const course = h.outlines.add();
    const noVideo = h.outlines.add(1, 75, null);
    const s = await h.student();
    await enroll(s, course.courseId);
    await enroll(s, noVideo.courseId);
    const play = (u: TestUser, c: string, l: string) =>
      request(h.app).post(`/playback/courses/${c}/lessons/${l}`).set(as(u));
    collect(await request(h.app).get(`/progress/courses/${course.courseId}`), 401); // UNAUTHORIZED
    // Spec 015: la docente puede pedir reproducción (si es dueña); los latidos siguen siendo solo de alumnos
    collect(
      await request(h.app)
        .post('/progress/heartbeat')
        .set(as(await h.teacher()))
        .send({ courseId: course.courseId, lessonId: course.lessons[0]!.id, positionSeconds: 1 }),
      403,
    ); // FORBIDDEN
    collect(await play(await h.teacher(), course.courseId, course.lessons[0]!.id), 403); // NO_ACCESS (no es dueña)
    collect(await play(await h.student(), course.courseId, course.lessons[0]!.id), 403); // NO_ACCESS
    collect(await request(h.app).get('/progress/courses/xyz').set(as(s)), 400); // VALIDATION_ERROR
    collect(await play(s, course.courseId, randomUUID()), 404); // NOT_FOUND
    collect(await play(s, noVideo.courseId, noVideo.lessons[0]!.id), 409); // VIDEO_NOT_AVAILABLE
    const pending = h.outlines.add(1, 75, null);
    pending.lessons[0]!.videoPending = true;
    await enroll(s, pending.courseId);
    collect(await play(s, pending.courseId, pending.lessons[0]!.id), 409); // VIDEO_PROCESSING
    collect(
      await request(h.app)
        .post(`/progress/courses/${course.courseId}/lessons/${course.lessons[0]!.id}/complete`)
        .set(as(s)),
      409,
    ); // LESSON_HAS_VIDEO
    h.outlines.down = true;
    collect(await play(s, course.courseId, course.lessons[0]!.id), 503); // SERVICE_UNAVAILABLE
    h.outlines.down = false;
    expect([...seen.keys()].sort()).toEqual([...documentedCodes].sort());
    for (const [code, message] of seen)
      expect(isSpanish(message), `${code}: "${message}"`).toBe(true);
  });
});
