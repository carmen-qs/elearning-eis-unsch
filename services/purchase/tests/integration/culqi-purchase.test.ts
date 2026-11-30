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
let chargeResponse: () => Response = () =>
  new Response(JSON.stringify({ object: 'charge', id: 'chr_test_1' }), { status: 201 });

const simulatedFetch = (async (url: string | URL | Request, init?: RequestInit) => {
  seen.push({
    url: String(url),
    method: init?.method ?? 'GET',
    body:
      typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null,
  });
  return chargeResponse();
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
  chargeResponse = () =>
    new Response(JSON.stringify({ object: 'charge', id: 'chr_test_1' }), { status: 201 });
  h.courses.add({ slug: 'algoritmos', priceCents: 10_000 });
});

const buy = (token: string, key: string = randomUUID()) =>
  request(h.app)
    .post('/purchases')
    .set('Authorization', `Bearer ${token}`)
    .set('Idempotency-Key', key)
    .send({ courseSlug: 'algoritmos', paymentToken: 'tkn_test_abc123', email: 'ana@example.com' });
const count = async (table: string) =>
  Number(
    (
      await h.db.$queryRawUnsafe<Array<{ n: bigint }>>(
        `SELECT count(*) AS n FROM purchase.${table}`,
      )
    )[0]!.n,
  );

describe('POST /purchases con CulqiGateway (Culqi simulado)', () => {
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

  it('con descuento se cobra el monto del servidor, no uno del navegador', async () => {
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
    // `amountCents` no existe en el contrato: se rechaza o se ignora, pero nunca se cobra.
    const charged = seen.find((c) => c.url.endsWith('/charges'))?.body?.['amount'];
    if (res.status === 201) expect(charged).toBe(10_000);
    else expect(charged).toBeUndefined();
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
