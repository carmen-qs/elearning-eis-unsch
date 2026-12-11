import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CulqiGateway } from '../../src/infrastructure/gateway/culqi-gateway.js';
import { startHarness, type Harness } from './helpers/harness.js';

/**
 * Webhook de Culqi con Basic Auth configurado (spec 013, contracts/webhook-basic-auth.md): los rechazos
 * responden 401 sin consultar a Culqi; con credenciales correctas el estado lo decide solo la re-consulta
 * (FR-030). La API de Culqi nunca se llama: `fetch` simulado.
 */
const USER = 'culqi-aviso';
const PASSWORD = 'contrasena-larga-de-prueba-123';
const basic = (u: string, p: string) => `Basic ${Buffer.from(`${u}:${p}`).toString('base64')}`;

interface Seen {
  method: string;
}
const seen: Seen[] = [];
let chargeResponse: () => Response = () => new Response('{}', { status: 503 });
let queryResponse: () => Response = () => new Response('{}', { status: 404 });

const simulatedFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
  seen.push({ method: init?.method ?? 'GET' });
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
  h = await startHarness(
    { PURCHASE_RATE_LIMIT: '60', CULQI_WEBHOOK_USER: USER, CULQI_WEBHOOK_PASSWORD: PASSWORD },
    { gateway },
  );
});
afterAll(async () => {
  await h?.stop();
});
beforeEach(async () => {
  await h.reset();
  seen.length = 0;
  chargeResponse = () => new Response('{}', { status: 503 });
  queryResponse = () => new Response('{}', { status: 404 });
  h.courses.add({ slug: 'algoritmos', priceCents: 10_000 });
});

const getCalls = () => seen.filter((c) => c.method === 'GET').length;
const statusOf = async () =>
  (await h.db.$queryRawUnsafe<Array<{ status: string }>>('SELECT status FROM purchase.payments'))[0]
    ?.status;
const enrollments = async () =>
  Number(
    (
      await h.db.$queryRawUnsafe<Array<{ n: bigint }>>(
        'SELECT count(*) AS n FROM purchase.enrollments',
      )
    )[0]?.n ?? 0,
  );

/** Un pago queda PENDIENTE porque Culqi no respondió al cobrar. */
async function pendingPayment(): Promise<string> {
  const s = await h.student();
  const res = await request(h.app)
    .post('/purchases')
    .set('Authorization', `Bearer ${s.token}`)
    .set('Idempotency-Key', randomUUID())
    .send({ courseSlug: 'algoritmos', paymentToken: 'tkn_test_abc123', email: 'ana@example.com' });
  expect(res.status).toBe(202);
  return res.body.purchase.id as string;
}

const event = (id: string, paymentIdInBody = 'MENTIRA') =>
  JSON.stringify({
    object: 'event',
    id,
    type: 'charge.creation.succeeded',
    creation_date: 1_700_000_000,
    data: JSON.stringify({ id: 'chr_test_77', metadata: { payment_id: paymentIdInBody } }),
  });

const send = (body: string, authorization?: string) => {
  const req = request(h.app).post('/webhooks/payment').set('Content-Type', 'application/json');
  if (authorization) req.set('Authorization', authorization);
  return req.send(body);
};

describe('webhook de Culqi con Basic Auth (spec 013)', () => {
  it.each([
    ['sin cabecera', undefined],
    ['contraseña incorrecta', basic(USER, 'otra')],
    ['usuario incorrecto', basic('otro', PASSWORD)],
    ['otro esquema', `Bearer ${Buffer.from(`${USER}:${PASSWORD}`).toString('base64')}`],
  ])('%s ⇒ 401 y ninguna consulta a Culqi', async (_caso, header) => {
    const paymentId = await pendingPayment();
    queryResponse = () =>
      new Response(
        JSON.stringify({
          object: 'charge',
          id: 'chr_test_77',
          outcome: { type: 'venta_exitosa' },
          metadata: { payment_id: paymentId },
        }),
        { status: 200 },
      );
    const res = await send(event(`evt_${randomUUID()}`, paymentId), header);
    expect(res.status).toBe(401);
    expect(res.headers['www-authenticate']).toBe('Basic realm="culqi-webhook"');
    expect(getCalls()).toBe(0);
    expect(await statusOf()).toBe('PENDING');
    expect(await enrollments()).toBe(0);
  });

  it('con credenciales correctas, el estado lo decide la re-consulta a Culqi (FR-030)', async () => {
    const paymentId = await pendingPayment();
    // El cuerpo dice otro pago («MENTIRA»), pero Culqi responde que el cargo es de este pago.
    queryResponse = () =>
      new Response(
        JSON.stringify({
          object: 'charge',
          id: 'chr_test_77',
          outcome: { type: 'venta_exitosa' },
          metadata: { payment_id: paymentId },
        }),
        { status: 200 },
      );
    const res = await send(event('evt_ok'), basic(USER, PASSWORD));
    expect(res.status).toBe(200);
    expect(getCalls()).toBeGreaterThan(0);
    expect(await statusOf()).toBe('PAID');
    expect(await enrollments()).toBe(1);
  });

  it('con credenciales correctas pero Culqi sin ese cargo, nada cambia', async () => {
    await pendingPayment();
    const res = await send(event('evt_inventado'), basic(USER, PASSWORD));
    expect(res.status).toBe(200);
    expect(await statusOf()).toBe('PENDING');
    expect(await enrollments()).toBe(0);
  });
});
