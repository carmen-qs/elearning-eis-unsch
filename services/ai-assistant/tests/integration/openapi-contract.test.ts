import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import request from 'supertest';
import { parse } from 'yaml';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PurchaseEventsConsumer } from '../../src/infrastructure/prisma/purchase-events-consumer.js';
import { VTT } from '../support/fakes.js';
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
  h.llm.mode = 'ok';
  h.captions.vtts.clear();
});

const as = (u: TestUser) => ({ Authorization: `Bearer ${u.token}` });
const TOKEN = 'token-interno-de-prueba';
async function setup() {
  const lessonId = randomUUID();
  const courseId = randomUUID();
  h.videos.set('videoabcdef123456', { lessonId, courseId });
  h.captions.vtts.set('videoabcdef123456', VTT);
  const ingest = await request(h.app)
    .post('/internal/ingest')
    .set('X-Internal-Token', TOKEN)
    .send({ videoUid: 'videoabcdef123456' });
  const s = await h.student();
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
    JSON.stringify({ userId: s.sub, courseId, type: 'PAID', expiresAt: null }),
  );
  const c = new PurchaseEventsConsumer({
    redis: h.redis.duplicate(),
    db: h.db,
    logger: { info() {}, warn() {}, error() {} },
  });
  await c.runOnce();
  await c.stop();
  return { lessonId, courseId, s, ingest };
}

describe('openapi.yaml', () => {
  it('es OpenAPI 3.1, operationId únicos, $ref válidos y esquemas compilables', () => {
    expect(doc.openapi).toMatch(/^3\.1/);
    expect(new Set(operations.map((o) => o.op.operationId)).size).toBe(operations.length);
    for (const ref of [...JSON.stringify(doc).matchAll(/"\$ref":"([^"]+)"/g)].map((m) => m[1]!))
      expect(resolve({ $ref: ref }), ref).toBeDefined();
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
        if (layer.route)
          for (const m of Object.keys(layer.route.methods))
            registered.add(`${m} ${String(layer.route.path).replace(/:(\w+)/g, '{$1}')}`);
        else if (layer.handle?.stack) walk(layer.handle.stack);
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
  it('ingesta interna, errores previos al flujo y el SSE documentado', async () => {
    conforms(await request(h.app).get('/health'), 'get', '/health');
    const { lessonId, s, ingest } = await setup();
    conforms(ingest, 'post', '/internal/ingest');
    conforms(
      await request(h.app).post('/internal/ingest').send({ videoUid: 'videoabcdef123456' }),
      'post',
      '/internal/ingest',
    );
    const sse = await request(h.app)
      .post(`/ai/lessons/${lessonId}/chat`)
      .set(as(s))
      .send({ question: 'quicksort pivote' });
    expect(sse.status).toBe(200);
    expect(
      doc.paths['/ai/lessons/{lessonId}/chat'].post.responses['200'].content['text/event-stream'],
    ).toBeDefined();
    conforms(
      await request(h.app)
        .post(`/ai/lessons/${randomUUID()}/chat`)
        .set(as(s))
        .send({ question: 'hola' }),
      'post',
      '/ai/lessons/{lessonId}/chat',
    ); // 409
    conforms(
      await request(h.app).post(`/ai/lessons/${lessonId}/chat`).set(as(s)).send({ question: '' }),
      'post',
      '/ai/lessons/{lessonId}/chat',
    ); // 400
    conforms(
      await request(h.app)
        .post(`/ai/lessons/${lessonId}/chat`)
        .set(as(await h.student()))
        .send({ question: 'hola' }),
      'post',
      '/ai/lessons/{lessonId}/chat',
    ); // 403
    conforms(
      await request(h.app)
        .post('/ai/webhooks/stream')
        .set('Content-Type', 'application/json')
        .send('{}'),
      'post',
      '/ai/webhooks/stream',
    ); // 401
  });
});

const SPANISH =
  /[áéíóúñ¿¡]|\b(de|del|la|el|los|las|que|no|tu|un|una|para|por|con|ya|se|es|en|debe|solo|curso|sesión|clase|mensajes)\b/i;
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
    const { lessonId, s } = await setup();
    const chat = (u: TestUser | null, id: string, question: string) => {
      const r = request(h.app).post(`/ai/lessons/${id}/chat`);
      return (u ? r.set(as(u)) : r).send({ question });
    };
    collect(await chat(null, lessonId, 'hola'), 401); // UNAUTHORIZED
    collect(await chat(await h.teacher(), lessonId, 'hola'), 403); // FORBIDDEN
    collect(await chat(await h.student(), lessonId, 'hola'), 403); // NO_ACCESS
    collect(await chat(s, lessonId, ''), 400); // VALIDATION_ERROR
    collect(await chat(s, randomUUID(), 'hola'), 409); // ASSISTANT_NOT_READY
    await h.redis.set(`ai:rl:${s.sub}`, '', 'EX', 1).catch(() => undefined);
    await h.redis.del(`ai:rl:${s.sub}`);
    const now = Date.now();
    await h.redis.zadd(
      `ai:rl:${s.sub}`,
      ...Array.from({ length: 20 }, (_, i) => [now - i, `m${i}`]).flat(),
    );
    collect(await chat(s, lessonId, 'quicksort'), 429); // RATE_LIMITED
    collect(await request(h.app).get('/ruta-que-no-existe'), 404); // NOT_FOUND
    h.redis.disconnect();
    // CAPTIONS_NOT_FAILED solo existe con subtítulos propios: lo provoca tests/integration/captions.test.ts.
    const skip = new Set(['SERVICE_UNAVAILABLE', 'CAPTIONS_NOT_FAILED']);
    expect([...seen.keys()].filter((k) => !skip.has(k)).sort()).toEqual(
      [...documentedCodes].filter((k) => !skip.has(k)).sort(),
    );
    for (const [code, message] of seen)
      expect(isSpanish(message), `${code}: "${message}"`).toBe(true);
  });
});
