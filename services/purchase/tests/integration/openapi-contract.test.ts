import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import request from 'supertest';
import { parse } from 'yaml';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { signBody } from '../../src/infrastructure/gateway/webhook-signature.js';
import { startHarness, WEBHOOK_SECRET, type Harness, type TestUser } from './helpers/harness.js';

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
  h = await startHarness({ PURCHASE_RATE_LIMIT: '1000' });
});
afterAll(async () => {
  await h?.stop();
});
beforeEach(async () => {
  await h.reset();
  h.courses.add({ slug: 'algoritmos', priceCents: 20_000 });
  const day = 86_400_000;
  h.courses.add({
    slug: 'intro',
    modality: 'free_limited',
    priceCents: null,
    accessWindow: { start: new Date(Date.now() - day), end: new Date(Date.now() + day) },
  });
});

const as = (u: TestUser) => ({ Authorization: `Bearer ${u.token}` });
const post = (path: string, u: TestUser, body: object, key?: string) => {
  const r = request(h.app).post(path).set(as(u));
  return (key ? r.set('Idempotency-Key', key) : r).send(body);
};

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
  it('compra, repetición, rechazo, pendiente, cotización e historial', async () => {
    conforms(await request(h.app).get('/health'), 'get', '/health');
    const s = await h.student();
    const buyBody = { courseSlug: 'algoritmos', paymentToken: 'tok_ok', email: 'a@b.pe' };
    const key = randomUUID();
    conforms(await post('/purchases', s, buyBody, key), 'post', '/purchases'); // 201
    conforms(await post('/purchases', s, buyBody, key), 'post', '/purchases'); // 200
    const s2 = await h.student();
    conforms(
      await post('/purchases', s2, { ...buyBody, paymentToken: 'tok_declined' }, randomUUID()),
      'post',
      '/purchases',
    ); // 402
    const s3 = await h.student();
    const pending = await post(
      '/purchases',
      s3,
      { ...buyBody, paymentToken: 'tok_timeout' },
      randomUUID(),
    );
    conforms(pending, 'post', '/purchases'); // 202
    conforms(
      await request(h.app).get(`/purchases/${pending.body.purchase.id}`).set(as(s3)),
      'get',
      '/purchases/{id}',
    );
    conforms(
      await post('/purchases/quote', s2, { courseSlug: 'algoritmos' }),
      'post',
      '/purchases/quote',
    );
    conforms(await request(h.app).get('/purchases/me').set(as(s)), 'get', '/purchases/me');
  });

  it('inscripciones gratuitas y acceso', async () => {
    const s = await h.student();
    const first = await post('/enrollments/free', s, { courseSlug: 'intro' });
    conforms(first, 'post', '/enrollments/free');
    conforms(
      await post('/enrollments/free', s, { courseSlug: 'intro' }),
      'post',
      '/enrollments/free',
    );
    conforms(await request(h.app).get('/enrollments/me').set(as(s)), 'get', '/enrollments/me');
    conforms(
      await request(h.app).get(`/enrollments/me/${first.body.courseId}/access`).set(as(s)),
      'get',
      '/enrollments/me/{courseId}/access',
    );
  });

  it('configuración pública de la pasarela', async () => {
    const s = await h.student();
    conforms(await request(h.app).get('/purchases/config').set(as(s)), 'get', '/purchases/config');
    conforms(await request(h.app).get('/purchases/config'), 'get', '/purchases/config');
  });

  it('3DS y token reutilizado (fake con tokens de un solo uso)', async () => {
    h.gateway.singleUseTokens = true;
    try {
      const s = await h.student();
      h.courses.add({ slug: 'redes', priceCents: 5_000 });
      const first = await post(
        '/purchases',
        s,
        { courseSlug: 'redes', paymentToken: 'tok_3ds', email: 'ana@example.com' },
        randomUUID(),
      );
      expect(first.status).toBe(202);
      conforms(first, 'post', '/purchases');
      expect(first.body.action).toEqual({ type: 'three_ds' });
      const reuse = await request(h.app)
        .post('/purchases')
        .set(as(s))
        .set('Idempotency-Key', randomUUID())
        .send({ courseSlug: 'redes', paymentToken: 'tok_3ds', email: 'ana@example.com' });
      expect(reuse.status).toBe(409);
      expect(documentedCodes).toContain(reuse.body.error.code);
      const done = await post(`/purchases/${first.body.purchase.id}/3ds`, s, {
        paymentToken: 'tok_3ds',
        email: 'ana@example.com',
        parameters3DS: { eci: '05' },
      });
      conforms(done, 'post', '/purchases/{id}/3ds');
      const again = await post(`/purchases/${first.body.purchase.id}/3ds`, s, {
        paymentToken: 'tok_3ds',
        email: 'ana@example.com',
        parameters3DS: { eci: '05' },
      });
      conforms(again, 'post', '/purchases/{id}/3ds');
      expect(documentedCodes).toContain(again.body.error.code);
    } finally {
      h.gateway.singleUseTokens = false;
    }
  });

  it('cupones y webhook', async () => {
    const d = await h.director();
    const created = await post('/coupons', d, {
      code: 'VERANO',
      discountPct: 10,
      validUntil: new Date(Date.now() + 86_400_000).toISOString(),
      maxUses: 3,
    });
    conforms(created, 'post', '/coupons');
    conforms(await request(h.app).get('/coupons').set(as(d)), 'get', '/coupons');
    conforms(
      await post(`/coupons/${created.body.id}/deactivate`, d, {}),
      'post',
      '/coupons/{id}/deactivate',
    );
    const raw = JSON.stringify({ reference: randomUUID() });
    const wh = await request(h.app)
      .post('/webhooks/payment')
      .set('Content-Type', 'application/json')
      .set('X-Signature', signBody(WEBHOOK_SECRET, Buffer.from(raw)))
      .send(raw);
    conforms(wh, 'post', '/webhooks/payment');
  });
});

/** Heurística: tildes, ñ o palabras vacías del español, y ninguna palabra típica del inglés. */
const SPANISH =
  /[áéíóúñ¿¡]|\b(de|del|la|el|los|las|que|no|tu|un|una|para|por|con|ya|se|es|en|debe|solo|curso|sesión)\b/i;
const ENGLISH =
  /\b(the|is|are|must|cannot|invalid|required|forbidden|unauthorized|not found|please|you)\b/i;
const isSpanish = (t: string) => SPANISH.test(t) && !ENGLISH.test(t);

describe('FR-018, SC-007: todos los errores están en español', () => {
  it('Libro de Reclamaciones (spec 018)', async () => {
    const complaint = {
      consumer: {
        name: 'Ana Quispe',
        docType: 'DNI',
        docNumber: '12345678',
        address: 'Jr. Lima 123',
        phone: '966123456',
        email: 'ana@example.com',
        isMinor: false,
      },
      good: { kind: 'service', amountCents: null, description: 'Introducción a SQL' },
      kind: 'queja',
      detail: 'La atención por correo tardó más de una semana.',
      request: 'Respuestas más rápidas.',
      accepted: true,
    };
    conforms(
      await request(h.app).post('/complaints').send(complaint).expect(201),
      'post',
      '/complaints',
    );
    conforms(
      await request(h.app)
        .post('/complaints')
        .send({ ...complaint, accepted: false })
        .expect(400),
      'post',
      '/complaints',
    );
    const d = await h.director();
    conforms(
      await request(h.app).get('/director/complaints').set(as(d)).expect(200),
      'get',
      '/director/complaints',
    );
    conforms(
      await request(h.app).get('/director/complaints?cursor=x').set(as(d)).expect(400),
      'get',
      '/director/complaints',
    );
    conforms(
      await request(h.app)
        .get('/director/complaints')
        .set(as(await h.student()))
        .expect(403),
      'get',
      '/director/complaints',
    );
    conforms(
      await request(h.app).get('/director/complaints').expect(401),
      'get',
      '/director/complaints',
    );
  });

  it('provoca cada código documentado y revisa su mensaje', async () => {
    const seen = new Map<string, string>();
    const collect = (res: request.Response, status: number) => {
      expect(res.status, res.text).toBe(status);
      seen.set(res.body.error.code, res.body.error.message);
    };
    const s = await h.student();
    const d = await h.director();
    const body = { courseSlug: 'algoritmos', paymentToken: 'tok_ok', email: 'a@b.pe' };
    const k = () => randomUUID();
    const future = new Date(Date.now() + 86_400_000).toISOString();

    collect(await request(h.app).post('/purchases').send(body), 401); // UNAUTHORIZED
    collect(await post('/purchases', await h.teacher(), body, k()), 403); // FORBIDDEN
    collect(await post('/purchases', await h.session({ ev: false }), body, k()), 403); // EMAIL_NOT_VERIFIED
    collect(await post('/purchases', s, { courseSlug: 'x' }, k()), 400); // VALIDATION_ERROR
    collect(await post('/purchases', s, { ...body, courseSlug: 'nada' }, k()), 404); // NOT_FOUND
    collect(await post('/purchases', s, { ...body, courseSlug: 'intro' }, k()), 422); // COURSE_NOT_PAID
    collect(await post('/purchases', s, { ...body, paymentToken: 'tok_declined' }, k()), 402); // PAYMENT_REJECTED

    const key = k();
    expect((await post('/purchases', s, body, key)).status).toBe(201);
    collect(await post('/purchases', s, { ...body, paymentToken: 'otro' }, key), 409); // IDEMPOTENCY_KEY_REUSED
    collect(await post('/purchases', s, body, k()), 409); // ALREADY_ENROLLED

    const p = await h.student();
    expect(
      (await post('/purchases', p, { ...body, paymentToken: 'tok_unavailable' }, k())).status,
    ).toBe(202);
    collect(await post('/purchases', p, body, k()), 409); // PURCHASE_PENDING

    // Token de un solo uso (Culqi) y 3DS: PAYMENT_TOKEN_REUSED, PAYMENT_TOKEN_MISMATCH, PURCHASE_NOT_PENDING
    h.gateway.singleUseTokens = true;
    try {
      const t = await h.student();
      const threeDs = { ...body, paymentToken: 'tok_3ds' };
      const first = await post('/purchases', t, threeDs, k());
      expect(first.status).toBe(202);
      collect(await post('/purchases', t, threeDs, k()), 409); // PAYMENT_TOKEN_REUSED
      const url = `/purchases/${first.body.purchase.id}/3ds`;
      const conf = { paymentToken: 'tok_3ds', email: 'a@b.pe', parameters3DS: { eci: '05' } };
      collect(await post(url, t, { ...conf, paymentToken: 'tok_otro' }), 409); // PAYMENT_TOKEN_MISMATCH
      expect((await post(url, t, conf)).status).toBe(200);
      collect(await post(url, t, conf), 409); // PURCHASE_NOT_PENDING
    } finally {
      h.gateway.singleUseTokens = false;
    }

    // REQUEST_IN_PROGRESS: la clave está reservada y aún no termina
    const q = await h.student();
    const busy = k();
    const { fingerprintOf } = await import('../../src/application/use-cases/purchase-course.js');
    await h.redis.set(
      `purchase:idem:{${q.sub}}:${busy}`,
      JSON.stringify({ state: 'processing', fingerprint: fingerprintOf(body) }),
      'EX',
      30,
    );
    collect(await post('/purchases', q, body, busy), 409);

    // cupones
    const coupon = (code: string, over: object = {}) =>
      post('/coupons', d, { code, discountPct: 10, validUntil: future, maxUses: 1, ...over });
    const c1 = await coupon('UNO');
    expect(c1.status).toBe(201);
    collect(await coupon('uno'), 409); // COUPON_CODE_TAKEN
    const off = await coupon('APAGADO');
    await post(`/coupons/${off.body.id}/deactivate`, d, {});
    const old = await coupon('VIEJO');
    await h.db.$executeRawUnsafe(
      `UPDATE purchase.coupons SET valid_from = now() - interval '2 days', valid_until = now() - interval '1 day' WHERE id = '${old.body.id}'::uuid`,
    );
    await coupon('FUTURO');
    await h.db.$executeRawUnsafe(
      `UPDATE purchase.coupons SET valid_from = now() + interval '1 day', valid_until = now() + interval '2 days' WHERE code = 'FUTURO'`,
    );
    const r = await h.student();
    const withCoupon = (code: string) => post('/purchases', r, { ...body, couponCode: code }, k());
    collect(await withCoupon('NOPE'), 409); // COUPON_NOT_FOUND
    collect(await withCoupon('APAGADO'), 409); // COUPON_INACTIVE
    collect(await withCoupon('VIEJO'), 409); // COUPON_EXPIRED
    collect(await withCoupon('FUTURO'), 409); // COUPON_NOT_STARTED
    expect((await withCoupon('UNO')).status).toBe(201);
    const r2 = await h.student();
    collect(await post('/purchases', r2, { ...body, couponCode: 'UNO' }, k()), 409); // COUPON_EXHAUSTED

    // inscripción gratuita
    const day = 86_400_000;
    h.courses.add({
      slug: 'pronto',
      modality: 'free_limited',
      priceCents: null,
      accessWindow: { start: new Date(Date.now() + day), end: new Date(Date.now() + 2 * day) },
    });
    h.courses.add({
      slug: 'cerrado',
      modality: 'free_limited',
      priceCents: null,
      accessWindow: { start: new Date(Date.now() - 2 * day), end: new Date(Date.now() - day) },
    });
    const f = await h.student();
    collect(await post('/enrollments/free', f, { courseSlug: 'algoritmos' }), 422); // COURSE_NOT_FREE
    collect(await post('/enrollments/free', f, { courseSlug: 'pronto' }), 422); // ACCESS_WINDOW_NOT_STARTED
    collect(await post('/enrollments/free', f, { courseSlug: 'cerrado' }), 422); // ACCESS_WINDOW_CLOSED
    // spec 017 (FR-026): «Próximamente»
    h.courses.add({ slug: 'proximamente', priceCents: 1_000, available: false });
    collect(await post('/enrollments/free', f, { courseSlug: 'proximamente' }), 409); // COURSE_NOT_AVAILABLE
    collect(await post('/purchases', f, { ...body, courseSlug: 'proximamente' }, k()), 409); // COURSE_NOT_AVAILABLE

    // límite de tasa y catálogo caído
    const lim = await h.student();
    const spent = await h.container.redis.set(`purchase:rl:{${lim.sub}}:buy`, '1000', 'EX', 300);
    expect(spent).toBe('OK');
    collect(await post('/purchases', lim, body, k()), 429); // RATE_LIMITED
    h.courses.down = true;
    collect(await post('/purchases', await h.student(), body, k()), 503); // SERVICE_UNAVAILABLE
    h.courses.down = false;

    expect([...seen.keys()].sort()).toEqual([...documentedCodes].sort());
    for (const [code, message] of seen) {
      expect(isSpanish(message), `${code}: "${message}" no parece español`).toBe(true);
    }
  });
});
