import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CulqiGateway } from '../../src/infrastructure/gateway/culqi-gateway.js';
import { startHarness, type Harness } from './helpers/harness.js';

/**
 * Compra con el adaptador real de Culqi, pero hablando con un `fetch` simulado: la API de Culqi
 * nunca se llama desde las pruebas automáticas (CI usa la pasarela falsa).
 */
interface Seen {
  url: string;
  method: string;
  body: Record<string, unknown> | null;
}
const seen: Seen[] = [];
const okCharge = () =>
  new Response(JSON.stringify({ object: 'charge', id: 'chr_test_1' }), { status: 201 });
let chargeResponse: () => Response = okCharge;
/** Respuesta a las consultas GET (listado/consulta de cargos). */
let queryResponse: () => Response = () =>
  new Response(JSON.stringify({ data: [] }), { status: 200 });

const simulatedFetch = (async (url: string | URL | Request, init?: RequestInit) => {
  seen.push({
    url: String(url),
    method: init?.method ?? 'GET',
    body:
      typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null,
  });
  return init?.method === 'POST' ? chargeResponse() : queryResponse();
}) as typeof fetch;

let h: Harness;
beforeAll(async () => {
  const gateway = new CulqiGateway({
    secretKey: 'sk_test_marcador0000',
    publicKey: 'pk_test_marcador0000',
    apiUrl: 'https://api.culqi.invalid/v2',
    fetchImpl: simulatedFetch,
  });
  h = await startHarness({ PURCHASE_RATE_LIMIT: '60' }, { gateway });
});
afterAll(async () => {
  await h?.stop();
});
beforeEach(async () => {
  await h.reset();
  seen.length = 0;
  chargeResponse = okCharge;
  queryResponse = () => new Response(JSON.stringify({ data: [] }), { status: 200 });
  h.courses.add({ slug: 'algoritmos', priceCents: 10_000 });
});

const buy = (token: string, key: string = randomUUID(), paymentToken = 'tkn_test_abc123') =>
  request(h.app)
    .post('/purchases')
    .set('Authorization', `Bearer ${token}`)
    .set('Idempotency-Key', key)
    .send({ courseSlug: 'algoritmos', paymentToken, email: 'ana@example.com' });
const count = async (table: string) =>
  Number(
    (
      await h.db.$queryRawUnsafe<Array<{ n: bigint }>>(
        `SELECT count(*) AS n FROM purchase.${table}`,
      )
    )[0]!.n,
  );

describe('POST /purchases con CulqiGateway (Culqi simulado)', () => {
  it('el cargo lleva el nombre del perfil en antifraud_details (el CulqiPanel muestra el nombre real)', async () => {
    const s = await h.student('Luis Alberto Ramos Ccoicca');
    expect((await buy(s.token)).status).toBe(201);
    const charge = seen.find((c) => c.method === 'POST' && c.url.endsWith('/charges'));
    expect(charge?.body?.['antifraud_details']).toEqual({
      first_name: 'Luis Alberto',
      last_name: 'Ramos Ccoicca',
    });
  });

  it('pago aprobado: un cargo, un pago PAID y una matrícula', async () => {
    const s = await h.student();
    const res = await buy(s.token);
    expect(res.status).toBe(201);
    expect(res.body.purchase).toMatchObject({ status: 'PAID', amountCents: 10_000 });
    expect(res.body.enrollment).toMatchObject({ type: 'PAID', hasAccess: true });
    expect(await count('payments')).toBe(1);
    expect(await count('enrollments')).toBe(1);
    const charges = seen.filter((c) => c.method === 'POST' && c.url.endsWith('/charges'));
    expect(charges).toHaveLength(1);
    expect(charges[0]!.body).toMatchObject({
      amount: 10_000,
      currency_code: 'PEN',
      email: 'ana@example.com',
      source_id: 'tkn_test_abc123',
      metadata: { payment_id: res.body.purchase.id },
    });
    const rows = await h.db.$queryRawUnsafe<Array<{ gateway_charge_id: string }>>(
      'SELECT gateway_charge_id FROM purchase.payments',
    );
    expect(rows[0]?.gateway_charge_id).toBe('chr_test_1');
  });

  it('el monto lo fija el servidor: un monto enviado por el navegador se rechaza y no hay cargo', async () => {
    const s = await h.student();
    const res = await request(h.app)
      .post('/purchases')
      .set('Authorization', `Bearer ${s.token}`)
      .set('Idempotency-Key', randomUUID())
      .send({
        courseSlug: 'algoritmos',
        paymentToken: 'tkn_test_abc123',
        email: 'ana@example.com',
        amountCents: 1,
      });
    expect(res.status).toBe(400);
    expect(seen.filter((c) => c.url.endsWith('/charges'))).toHaveLength(0);
  });

  it('la repetición con la misma clave no vuelve a llamar a Culqi', async () => {
    const s = await h.student();
    const key = randomUUID();
    expect((await buy(s.token, key)).status).toBe(201);
    expect((await buy(s.token, key)).status).toBe(200);
    expect(seen.filter((c) => c.url.endsWith('/charges') && c.method === 'POST')).toHaveLength(1);
    expect(await count('enrollments')).toBe(1);
  });

  it('Culqi caído: 202, pago pendiente, sin matrícula y sin segundo cargo', async () => {
    chargeResponse = () => new Response('{}', { status: 503 });
    const s = await h.student();
    const res = await buy(s.token);
    expect(res.status).toBe(202);
    expect(res.body.purchase.status).toBe('PENDING');
    expect(await count('enrollments')).toBe(0);
    expect(seen.filter((c) => c.method === 'POST')).toHaveLength(1);
  });
});

const postCount = () =>
  seen.filter((c) => c.method === 'POST' && c.url.endsWith('/charges')).length;

describe('rechazos (US2)', () => {
  it('fondos insuficientes: 402 con mensaje en español, pago REJECTED, sin matrícula y se puede reintentar', async () => {
    chargeResponse = () =>
      new Response(
        JSON.stringify({
          object: 'error',
          type: 'card_error',
          charge_id: 'chr_test_9',
          code: 'card_declined',
          decline_code: 'insufficient_funds',
          merchant_message: 'detalle interno',
        }),
        { status: 400 },
      );
    const s = await h.student();
    const res = await buy(s.token, randomUUID(), 'tkn_test_malo');
    expect(res.status).toBe(402);
    expect(res.body.error.code).toBe('PAYMENT_REJECTED');
    expect(res.body.error.message).toMatch(/fondos/i);
    expect(JSON.stringify(res.body)).not.toMatch(/interno|merchant/);
    expect(res.body.error.details.purchase.status).toBe('REJECTED');
    expect(await count('enrollments')).toBe(0);
    // Con otra tarjeta (token nuevo) se puede volver a intentar y paga.
    chargeResponse = okCharge;
    const retry = await buy(s.token, randomUUID(), 'tkn_test_bueno');
    expect(retry.status).toBe(201);
    expect(await count('enrollments')).toBe(1);
  });
});

describe('un solo cargo (US3)', () => {
  it('20 solicitudes simultáneas con la misma clave: un cargo, un pago y una matrícula', async () => {
    const s = await h.student();
    const key = randomUUID();
    const all = await Promise.all(Array.from({ length: 20 }, () => buy(s.token, key)));
    expect(all.filter((r) => r.status === 201)).toHaveLength(1);
    expect(all.every((r) => [200, 201, 409].includes(r.status))).toBe(true);
    expect(postCount()).toBe(1);
    expect(await count('payments')).toBe(1);
    expect(await count('enrollments')).toBe(1);
  });

  it('un token ya usado con otra clave: 409 PAYMENT_TOKEN_REUSED y Culqi no se llama', async () => {
    chargeResponse = () =>
      new Response(JSON.stringify({ type: 'card_error', decline_code: 'insufficient_funds' }), {
        status: 400,
      });
    const s = await h.student();
    expect((await buy(s.token, randomUUID(), 'tkn_test_gastado')).status).toBe(402);
    const again = await buy(s.token, randomUUID(), 'tkn_test_gastado');
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('PAYMENT_TOKEN_REUSED');
    expect(postCount()).toBe(1);
  });

  it('en la base solo queda el hash del token', async () => {
    const s = await h.student();
    await buy(s.token, randomUUID(), 'tkn_test_secreto123');
    const rows = await h.db.$queryRawUnsafe<Array<{ token_hash: string }>>(
      'SELECT token_hash FROM purchase.payments',
    );
    expect(rows[0]?.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(rows)).not.toContain('tkn_test_secreto123');
  });

  it('resultado desconocido: queda pendiente y el reconciliador lo cierra consultando, sin segundo cargo', async () => {
    chargeResponse = () => new Response('{}', { status: 503 });
    const s = await h.student();
    const res = await buy(s.token);
    expect(res.status).toBe(202);
    const paymentId = res.body.purchase.id as string;
    // Culqi sigue sin responder al listado: continúa pendiente.
    queryResponse = () => new Response('{}', { status: 503 });
    await h.container.deps.resolve.reconcileBatch(0);
    expect(
      (
        await h.db.$queryRawUnsafe<Array<{ status: string }>>(
          'SELECT status FROM purchase.payments',
        )
      )[0]?.status,
    ).toBe('PENDING');
    // Culqi ya muestra el cargo (cobrado aunque la respuesta se perdió): se confirma.
    queryResponse = () =>
      new Response(
        JSON.stringify({ data: [{ id: 'chr_test_77', metadata: { payment_id: paymentId } }] }),
        { status: 200 },
      );
    const r = await h.container.deps.resolve.reconcileBatch(0);
    expect(r.resolved).toBe(1);
    expect(await count('enrollments')).toBe(1);
    expect(postCount()).toBe(1); // jamás se reintentó el cobro
  });
});

describe('webhook de Culqi (US6): sin firma, se re-consulta', () => {
  const sendEvent = (id: string, chargeId = 'chr_test_77', type = 'charge.creation.succeeded') =>
    request(h.app)
      .post('/webhooks/payment')
      .set('Content-Type', 'application/json')
      .send(
        JSON.stringify({
          object: 'event',
          id,
          type,
          creation_date: 1_700_000_000,
          data: JSON.stringify({ id: chargeId, metadata: { payment_id: 'MENTIRA' } }),
        }),
      );
  const chargeOf = (paymentId: string, outcome = 'venta_exitosa') =>
    new Response(
      JSON.stringify({
        object: 'charge',
        id: 'chr_test_77',
        outcome: { type: outcome },
        metadata: { payment_id: paymentId },
      }),
      { status: 200 },
    );
  const getCalls = () => seen.filter((c) => c.method === 'GET').length;
  const pendingPayment = async () => {
    chargeResponse = () => new Response('{}', { status: 503 });
    const s = await h.student();
    const res = await buy(s.token);
    expect(res.status).toBe(202);
    chargeResponse = okCharge;
    return { s, paymentId: res.body.purchase.id as string };
  };
  const statusOf = async () =>
    (
      await h.db.$queryRawUnsafe<Array<{ status: string }>>('SELECT status FROM purchase.payments')
    )[0]?.status;

  it('un aviso real confirma el pago según la respuesta de Culqi y matricula una sola vez', async () => {
    const { paymentId } = await pendingPayment();
    queryResponse = () => chargeOf(paymentId);
    const wh = await sendEvent('evt_a');
    expect(wh.status).toBe(200);
    expect(await statusOf()).toBe('PAID');
    expect(await count('enrollments')).toBe(1);
    const consultas = getCalls();
    // El mismo aviso otra vez (Culqi reintenta): sin efectos y sin volver a consultar a Culqi.
    expect((await sendEvent('evt_a')).status).toBe(200);
    expect(getCalls()).toBe(consultas);
    expect(await count('enrollments')).toBe(1);
    expect(await count('processed_gateway_events')).toBe(1);
    await h.container.relay.runOnce();
  });

  it('un aviso inventado (Culqi no tiene ese cargo) no cambia nada', async () => {
    const { s } = await pendingPayment();
    queryResponse = () => new Response('{}', { status: 404 });
    expect((await sendEvent('evt_falso')).status).toBe(200);
    expect(await statusOf()).toBe('PENDING');
    expect(await count('enrollments')).toBe(0);
    expect(s).toBeDefined();
  });

  it('un aviso que habla de otro pago (metadata distinta en Culqi) no cambia nada', async () => {
    await pendingPayment();
    queryResponse = () => chargeOf(randomUUID());
    expect((await sendEvent('evt_ajeno')).status).toBe(200);
    expect(await statusOf()).toBe('PENDING');
  });

  it('si Culqi dice que fue rechazado, el pago queda rechazado aunque el aviso diga "exitoso"', async () => {
    const { paymentId } = await pendingPayment();
    queryResponse = () => chargeOf(paymentId, 'rechazada');
    expect((await sendEvent('evt_r')).status).toBe(200);
    expect(await statusOf()).toBe('REJECTED');
    expect(await count('enrollments')).toBe(0);
  });

  it('Culqi caído al re-consultar: responde 200, el pago sigue pendiente y se podrá reprocesar', async () => {
    const { paymentId } = await pendingPayment();
    queryResponse = () => new Response('{}', { status: 503 });
    expect((await sendEvent('evt_b')).status).toBe(200);
    expect(await statusOf()).toBe('PENDING');
    queryResponse = () => chargeOf(paymentId);
    expect((await sendEvent('evt_b')).status).toBe(200); // mismo id: no se había registrado
    expect(await statusOf()).toBe('PAID');
  });

  it.each(['no json', '{"x":1}', '[]', ''])(
    'cuerpo ilegible (%j): 200 sin efectos ni 500',
    async (raw) => {
      await pendingPayment();
      const wh = await request(h.app)
        .post('/webhooks/payment')
        .set('Content-Type', 'application/json')
        .send(raw);
      expect(wh.status).toBe(200);
      expect(await statusOf()).toBe('PENDING');
    },
  );
});

describe('Yape (US4)', () => {
  it('un token de Yape (ype_…) se cobra igual que uno de tarjeta', async () => {
    const s = await h.student();
    const res = await buy(s.token, randomUUID(), 'ype_test_abc123');
    expect(res.status).toBe(201);
    const charge = seen.find((c) => c.method === 'POST' && c.url.endsWith('/charges'));
    expect(charge?.body?.['source_id']).toBe('ype_test_abc123');
    expect(await count('enrollments')).toBe(1);
  });

  it('un código de Yape vencido o inválido: rechazo claro en español y se puede reintentar', async () => {
    chargeResponse = () =>
      new Response(JSON.stringify({ type: 'card_error', code: 'invalid_otp' }), { status: 400 });
    const s = await h.student();
    const res = await buy(s.token, randomUUID(), 'ype_test_vencido');
    expect(res.status).toBe(402);
    expect(res.body.error.message).toMatch(/Yape|banco|otra tarjeta/i);
    chargeResponse = okCharge;
    expect((await buy(s.token, randomUUID(), 'ype_test_nuevo')).status).toBe(201);
  });

  it.each(['tkn test', 'tkn_<script>', 'x'.repeat(201), ''])(
    'un token con formato inválido (%j) se rechaza con 400 sin llamar a Culqi',
    async (bad) => {
      const s = await h.student();
      const res = await buy(s.token, randomUUID(), bad);
      expect(res.status).toBe(400);
      expect(postCount()).toBe(0);
    },
  );
});

describe('3DS (US5) con Culqi simulado', () => {
  const params = { eci: '05', xid: 'abc', cavv: 'def', protocolVersion: '2.2.0' };
  const review = () => new Response(JSON.stringify({ action_code: 'REVIEW' }), { status: 200 });
  const confirm = (tokenJwt: string, id: string, over: Record<string, unknown> = {}) =>
    request(h.app)
      .post(`/purchases/${id}/3ds`)
      .set('Authorization', `Bearer ${tokenJwt}`)
      .send({
        paymentToken: 'tkn_test_3ds',
        email: 'ana@example.com',
        parameters3DS: params,
        ...over,
      });
  const chargePosts = () => seen.filter((c) => c.method === 'POST' && c.url.endsWith('/charges'));

  it('REVIEW: 202 con acción 3DS; al completar, el mismo token se reenvía con authentication_3DS y matricula', async () => {
    chargeResponse = review;
    const s = await h.student();
    const first = await buy(s.token, randomUUID(), 'tkn_test_3ds');
    expect(first.status).toBe(202);
    expect(first.body.action).toEqual({ type: 'three_ds' });
    expect(first.body.purchase.status).toBe('PENDING');
    expect(await count('enrollments')).toBe(0);

    chargeResponse = okCharge;
    const done = await confirm(s.token, first.body.purchase.id);
    expect(done.status).toBe(200);
    expect(done.body.purchase.status).toBe('PAID');
    expect(done.body.enrollment).toMatchObject({ hasAccess: true });
    expect(chargePosts()).toHaveLength(2);
    expect(chargePosts()[1]!.body).toMatchObject({
      source_id: 'tkn_test_3ds',
      authentication_3DS: params,
    });
    expect(await count('enrollments')).toBe(1);
  });

  it('doble clic al confirmar: un solo reenvío a Culqi', async () => {
    chargeResponse = review;
    const s = await h.student();
    const first = await buy(s.token, randomUUID(), 'tkn_test_3ds');
    chargeResponse = okCharge;
    const all = await Promise.all([
      confirm(s.token, first.body.purchase.id),
      confirm(s.token, first.body.purchase.id),
      confirm(s.token, first.body.purchase.id),
    ]);
    expect(all.filter((r) => r.status === 200)).toHaveLength(1);
    expect(all.filter((r) => r.status === 409)).toHaveLength(2);
    expect(chargePosts()).toHaveLength(2);
    expect(await count('enrollments')).toBe(1);
  });

  it('token distinto, pago ajeno o inexistente: se rechazan sin cobrar', async () => {
    chargeResponse = review;
    const s = await h.student();
    const other = await h.student();
    const first = await buy(s.token, randomUUID(), 'tkn_test_3ds');
    chargeResponse = okCharge;
    const bad = await confirm(s.token, first.body.purchase.id, { paymentToken: 'tkn_test_otro' });
    expect(bad.status).toBe(409);
    expect(bad.body.error.code).toBe('PAYMENT_TOKEN_MISMATCH');
    expect((await confirm(other.token, first.body.purchase.id)).status).toBe(404);
    expect((await confirm(s.token, randomUUID())).status).toBe(404);
    expect(chargePosts()).toHaveLength(1);
  });

  it('parámetros 3DS inválidos (no objeto o demasiado grandes): 400', async () => {
    chargeResponse = review;
    const s = await h.student();
    const first = await buy(s.token, randomUUID(), 'tkn_test_3ds');
    expect((await confirm(s.token, first.body.purchase.id, { parameters3DS: 'x' })).status).toBe(
      400,
    );
    expect(
      (
        await confirm(s.token, first.body.purchase.id, {
          parameters3DS: { cavv: 'x'.repeat(5_000) },
        })
      ).status,
    ).toBe(400);
    expect(chargePosts()).toHaveLength(1);
  });

  it('el banco rechaza tras el 3DS: 402 y sin matrícula', async () => {
    chargeResponse = review;
    const s = await h.student();
    const first = await buy(s.token, randomUUID(), 'tkn_test_3ds');
    chargeResponse = () =>
      new Response(JSON.stringify({ type: 'card_error', decline_code: 'fraudulent' }), {
        status: 400,
      });
    const res = await confirm(s.token, first.body.purchase.id);
    expect(res.status).toBe(402);
    expect(res.body.error.message).toMatch(/banco/i);
    expect(await count('enrollments')).toBe(0);
  });

  it('un 3DS abandonado no bloquea: un nuevo intento con otro token reemplaza al anterior', async () => {
    chargeResponse = review;
    const s = await h.student();
    const first = await buy(s.token, randomUUID(), 'tkn_test_3ds');
    expect(first.status).toBe(202);
    chargeResponse = okCharge;
    const retry = await buy(s.token, randomUUID(), 'tkn_test_nueva');
    expect(retry.status).toBe(201);
    const rows = await h.db.$queryRawUnsafe<Array<{ status: string }>>(
      'SELECT status FROM purchase.payments ORDER BY created_at',
    );
    expect(rows.map((r) => r.status)).toEqual(['EXPIRED', 'PAID']);
    expect(await count('enrollments')).toBe(1);
    // El 3DS viejo ya no puede completarse ni cobrar.
    const late = await confirm(s.token, first.body.purchase.id);
    expect(late.status).toBe(409);
    expect(chargePosts()).toHaveLength(2);
  });

  it('un token de Yape no usa 3DS: se aprueba directo', async () => {
    const s = await h.student();
    expect((await buy(s.token, randomUUID(), 'ype_test_1')).status).toBe(201);
  });
});
