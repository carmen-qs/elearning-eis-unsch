import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, WEBHOOK_SECRET, type Harness } from './helpers/harness.js';
import { signBody } from '../../src/infrastructure/gateway/webhook-signature.js';

let h: Harness;
beforeAll(async () => {
  h = await startHarness({ PURCHASE_RATE_LIMIT: '60' });
});
afterAll(async () => {
  await h?.stop();
});
beforeEach(async () => {
  await h.reset();
  h.courses.add({ slug: 'algoritmos', priceCents: 10_000 });
});

const buy = (token: string, body: object, key: string = randomUUID()) =>
  request(h.app)
    .post('/purchases')
    .set('Authorization', `Bearer ${token}`)
    .set('Idempotency-Key', key)
    .send(body);
const body = (over: object = {}) => ({
  courseSlug: 'algoritmos',
  paymentToken: 'tok_ok',
  email: 'ana@example.com',
  ...over,
});
const count = async (table: string) =>
  Number(
    (
      await h.db.$queryRawUnsafe<Array<{ n: bigint }>>(
        `SELECT count(*) AS n FROM purchase.${table}`,
      )
    )[0]!.n,
  );

/** Eventos del stream de un usuario (el relé de fondo puede publicar tras el reinicio entre pruebas). */
const eventsOf = async (userId: string) =>
  (await h.redis.xrange('purchase:events', '-', '+'))
    .map(([, f]) => ({
      type: f[1] as string,
      payload: JSON.parse(f[7] as string) as { userId?: string },
    }))
    .filter((e) => e.payload.userId === userId);

describe('GET /health', () => {
  it('comprueba Postgres y Redis', async () => {
    const res = await request(h.app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', service: 'purchase' });
  });
});

describe('GET /purchases/config', () => {
  it('con la pasarela falsa informa gateway=fake y sin llave pública', async () => {
    const s = await h.student();
    const res = await request(h.app)
      .get('/purchases/config')
      .set('Authorization', `Bearer ${s.token}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ gateway: 'fake', publicKey: null });
    expect(res.headers['cache-control']).toBe('no-store');
  });
  it('exige sesión', async () => {
    expect((await request(h.app).get('/purchases/config')).status).toBe(401);
  });
});

describe('POST /purchases', () => {
  it('compra feliz: 201, pago, inscripción y eventos en el stream', async () => {
    const s = await h.student();
    const res = await buy(s.token, body());
    expect(res.status).toBe(201);
    expect(res.body.purchase).toMatchObject({
      status: 'PAID',
      amountCents: 10_000,
      courseSlug: 'algoritmos',
    });
    expect(res.body.enrollment).toMatchObject({ type: 'PAID', hasAccess: true, expiresAt: null });
    expect(await count('payments')).toBe(1);
    expect(await count('enrollments')).toBe(1);
    await h.container.relay.runOnce();
    const types = (await eventsOf(s.sub)).map((e) => e.type);
    expect(types.sort()).toEqual(['enrollment.created', 'payment.confirmed']);
  });

  it('repetir la misma petición: 200 con Idempotent-Replayed y un solo cobro', async () => {
    const s = await h.student();
    const key = randomUUID();
    const first = await buy(s.token, body(), key);
    const again = await buy(s.token, body(), key);
    expect(first.status).toBe(201);
    expect(again.status).toBe(200);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.body).toEqual(first.body);
    expect(h.gateway.chargeCalls).toBe(1);
  });

  it('SC-001: 50 peticiones concurrentes con la misma clave cobran exactamente una vez', async () => {
    const s = await h.student();
    const key = randomUUID();
    const results = await Promise.all(Array.from({ length: 50 }, () => buy(s.token, body(), key)));
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((c) => c === 201)).toHaveLength(1);
    expect(statuses.every((c) => c === 201 || c === 200 || c === 409)).toBe(true);
    expect(h.gateway.chargeCalls).toBe(1);
    expect(await count('payments')).toBe(1);
    expect(await count('enrollments')).toBe(1);
  });

  it('claves distintas en paralelo para el mismo curso: un solo cobro', async () => {
    const s = await h.student();
    const results = await Promise.all(Array.from({ length: 10 }, () => buy(s.token, body())));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(h.gateway.chargeCalls).toBe(1);
    expect(await count('enrollments')).toBe(1);
  });

  it('misma clave con otra solicitud: 409 IDEMPOTENCY_KEY_REUSED', async () => {
    const s = await h.student();
    const key = randomUUID();
    await buy(s.token, body(), key);
    const res = await buy(s.token, body({ paymentToken: 'tok_otro' }), key);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('pago rechazado: 402 en español y sin inscripción', async () => {
    const s = await h.student();
    const res = await buy(s.token, body({ paymentToken: 'tok_declined' }));
    expect(res.status).toBe(402);
    expect(res.body.error.code).toBe('PAYMENT_REJECTED');
    expect(res.body.error.message).toContain('rechazado');
    expect(await count('enrollments')).toBe(0);
    expect(
      (
        await h.db.$queryRawUnsafe<Array<{ status: string }>>(
          'SELECT status FROM purchase.payments',
        )
      )[0]?.status,
    ).toBe('REJECTED');
  });

  it('timeout de la pasarela: 202 pendiente, sin inscripción; el reconciliador la confirma', async () => {
    const s = await h.student();
    const res = await buy(s.token, body({ paymentToken: 'tok_timeout' }));
    expect(res.status).toBe(202);
    expect(res.body.purchase.status).toBe('PENDING');
    expect(await count('enrollments')).toBe(0);
    const r = await h.container.deps.resolve.reconcileBatch(0);
    expect(r).toEqual({ checked: 1, resolved: 1 });
    expect(await count('enrollments')).toBe(1);
    expect(h.gateway.chargeCalls).toBe(1);
    const status = await request(h.app)
      .get(`/purchases/${res.body.purchase.id}`)
      .set('Authorization', `Bearer ${s.token}`);
    expect(status.body.status).toBe('PAID');
  });

  it('ya inscrito: 409 ALREADY_ENROLLED', async () => {
    const s = await h.student();
    await buy(s.token, body());
    const res = await buy(s.token, body());
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ALREADY_ENROLLED');
  });

  it('curso inexistente 404; gratuito 422; catálogo caído 503 sin cobrar', async () => {
    const s = await h.student();
    expect((await buy(s.token, body({ courseSlug: 'nada' }))).status).toBe(404);
    h.courses.add({ slug: 'gratis', modality: 'free_limited', priceCents: null });
    expect((await buy(s.token, body({ courseSlug: 'gratis' }))).status).toBe(422);
    h.courses.down = true;
    const res = await buy(s.token, body());
    h.courses.down = false;
    expect(res.status).toBe(503);
    expect(h.gateway.chargeCalls).toBe(0);
  });

  it('validación y autorización', async () => {
    const s = await h.student();
    expect((await request(h.app).post('/purchases').send(body())).status).toBe(401);
    const unverified = await h.session({ ev: false });
    expect((await buy(unverified.token, body())).status).toBe(403);
    expect((await buy((await h.teacher()).token, body())).status).toBe(403);
    expect((await buy((await h.director()).token, body())).status).toBe(403);
    expect((await buy(s.token, { courseSlug: 'x' })).status).toBe(400);
    expect((await buy(s.token, { ...body(), extra: 1 })).status).toBe(400);
    expect((await buy(s.token, body({ email: 'no-es-correo' }))).status).toBe(400);
    const noKey = await request(h.app)
      .post('/purchases')
      .set('Authorization', `Bearer ${s.token}`)
      .send(body());
    expect(noKey.status).toBe(400);
    const shortKey = await buy(s.token, body(), 'corta');
    expect(shortKey.status).toBe(400);
  });

  it('límite de tasa: 429 con Retry-After', async () => {
    const s = await h.student();
    let last;
    for (let i = 0; i < 61; i++) last = await buy(s.token, body({ courseSlug: 'nada' }));
    expect(last!.status).toBe(429);
    expect(last!.headers['retry-after']).toBeDefined();
  });

  it('Redis caído: 503 sin cobrar', async () => {
    const s = await h.student();
    const key = randomUUID();
    const orig = h.container.redis.set.bind(h.container.redis);
    (h.container.redis as unknown as { set: unknown }).set = async () => {
      throw new Error('redis caído');
    };
    const res = await buy(s.token, body(), key);
    (h.container.redis as unknown as { set: unknown }).set = orig;
    expect(res.status).toBe(503);
    expect(h.gateway.chargeCalls).toBe(0);
  });

  it('no registra el token de pago en la base de datos', async () => {
    const s = await h.student();
    await buy(s.token, body({ paymentToken: 'tok_ok' }));
    const dump = JSON.stringify(await h.db.$queryRawUnsafe('SELECT * FROM purchase.payments'));
    expect(dump).not.toContain('tok_ok');
  });
});

describe('POST /webhooks/payment', () => {
  it('con firma válida resuelve el pago pendiente de forma idempotente', async () => {
    const s = await h.student();
    const res = await buy(s.token, body({ paymentToken: 'tok_timeout' }));
    const raw = JSON.stringify({ reference: res.body.purchase.id });
    const sig = signBody(WEBHOOK_SECRET, Buffer.from(raw));
    for (let i = 0; i < 2; i++) {
      const wh = await request(h.app)
        .post('/webhooks/payment')
        .set('Content-Type', 'application/json')
        .set('X-Signature', sig)
        .send(raw);
      expect(wh.status).toBe(200);
    }
    expect(await count('enrollments')).toBe(1);
    expect(h.gateway.chargeCalls).toBe(1);
    await h.container.relay.runOnce();
    const created = (await eventsOf(s.sub)).filter((e) => e.type === 'enrollment.created');
    expect(created).toHaveLength(1);
  });

  it('firma inválida o ausente: 401', async () => {
    const raw = JSON.stringify({ reference: randomUUID() });
    expect(
      (
        await request(h.app)
          .post('/webhooks/payment')
          .set('Content-Type', 'application/json')
          .set('X-Signature', 'mala')
          .send(raw)
      ).status,
    ).toBe(401);
    expect(
      (
        await request(h.app)
          .post('/webhooks/payment')
          .set('Content-Type', 'application/json')
          .send(raw)
      ).status,
    ).toBe(401);
  });

  it('referencia desconocida: 200 ignorado', async () => {
    const raw = JSON.stringify({ reference: randomUUID() });
    const res = await request(h.app)
      .post('/webhooks/payment')
      .set('Content-Type', 'application/json')
      .set('X-Signature', signBody(WEBHOOK_SECRET, Buffer.from(raw)))
      .send(raw);
    expect(res.status).toBe(200);
  });
});

describe('spec 017 (FR-026): curso «Próximamente»', () => {
  it('comprar responde 409 COURSE_NOT_AVAILABLE sin registrar pago', async () => {
    h.courses.add({ slug: 'pronto', priceCents: 10_000, available: false });
    const s = await h.student();
    const res = await buy(s.token, body({ courseSlug: 'pronto' }));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('COURSE_NOT_AVAILABLE');
    expect(res.body.error.message).toBe('Este curso aún no está disponible');
    expect(await count('payments')).toBe(0);
  });
});
