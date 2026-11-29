import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import request from 'supertest';
import { parse } from 'yaml';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CourseCompletedConsumer } from '../../src/infrastructure/redis/course-completed-consumer.js';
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
async function issue(): Promise<{ s: TestUser; code: string }> {
  const s = await h.student('Ana Quispe Huamán');
  h.users.add(s.sub, 'Ana Quispe Huamán');
  const courseId = h.courses.add();
  await h.redis.xadd(
    'progress:events',
    '*',
    'type',
    'course.completed',
    'occurredAt',
    new Date().toISOString(),
    'requestId',
    'r',
    'payload',
    JSON.stringify({
      userId: s.sub,
      courseId,
      completedAt: new Date().toISOString(),
      progressPct: 100,
    }),
  );
  const c = new CourseCompletedConsumer({
    redis: h.redis.duplicate(),
    issue: h.container.deps.issue,
    logger: { info() {}, warn() {}, error() {} },
  });
  await c.runOnce();
  await c.stop();
  const code = (await request(h.app).get('/certificates/me').set(as(s))).body.items[0]
    .code as string;
  return { s, code };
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
  it('verificación, lista y descarga', async () => {
    conforms(await request(h.app).get('/health'), 'get', '/health');
    const { s, code } = await issue();
    conforms(
      await request(h.app).get(`/certificates/verify/${code}`),
      'get',
      '/certificates/verify/{code}',
    );
    conforms(
      await request(h.app).get('/certificates/verify/EIS-AAAA-AAAA-AAAA'),
      'get',
      '/certificates/verify/{code}',
    );
    conforms(await request(h.app).get('/certificates/me').set(as(s)), 'get', '/certificates/me');
    const pdf = await request(h.app).get(`/certificates/${code}/pdf`).set(as(s));
    expect(pdf.status).toBe(200);
    expect(
      doc.paths['/certificates/{code}/pdf'].get.responses['200'].content['application/pdf'],
    ).toBeDefined();
    conforms(
      await request(h.app)
        .get(`/certificates/${code}/pdf`)
        .set(as(await h.student())),
      'get',
      '/certificates/{code}/pdf',
    );
  });
});

/** Heurística: tildes, ñ o palabras vacías del español, y ninguna palabra típica del inglés. */
const SPANISH =
  /[áéíóúñ¿¡]|\b(de|del|la|el|los|las|que|no|tu|un|una|para|por|con|ya|se|es|en|debe|solo|curso|sesión|certificado)\b/i;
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
    const { s, code } = await issue();
    collect(await request(h.app).get('/certificates/me'), 401); // UNAUTHORIZED
    collect(
      await request(h.app)
        .get('/certificates/me')
        .set(as(await h.teacher())),
      403,
    ); // FORBIDDEN
    collect(await request(h.app).get(`/certificates/verify/${'x'.repeat(41)}`), 400); // VALIDATION_ERROR
    collect(
      await request(h.app)
        .get(`/certificates/${code}/pdf`)
        .set(as(await h.student())),
      404,
    ); // NOT_FOUND
    expect(s).toBeDefined();
    expect([...seen.keys()].sort()).toEqual([...documentedCodes].sort());
    for (const [c, message] of seen) expect(isSpanish(message), `${c}: "${message}"`).toBe(true);
  });
});
