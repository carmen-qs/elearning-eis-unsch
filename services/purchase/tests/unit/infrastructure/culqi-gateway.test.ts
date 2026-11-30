import { describe, expect, it } from 'vitest';
import { GatewayUnavailableError } from '../../../src/application/ports/index.js';
import { CulqiGateway } from '../../../src/infrastructure/gateway/culqi-gateway.js';

const SK = 'sk_test_marcador0000';
const PK = 'pk_test_marcador0000';

const req = {
  reference: '6f1c1d0e-1111-4222-8333-444455556666',
  amountCents: 9_900,
  currency: 'PEN' as const,
  token: 'tkn_test_abc123',
  email: 'estudiante@demo.pe',
  description: 'Curso Bases de datos',
};

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
}

/** `fetch` simulado: registra las llamadas y responde con lo indicado (nunca sale a la red). */
function fakeFetch(respond: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const impl = (async (url: string | URL | Request, init?: RequestInit) => {
    const call: Call = {
      url: String(url),
      method: init?.method ?? 'GET',
      headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)),
      body: typeof init?.body === 'string' ? init.body : undefined,
    };
    calls.push(call);
    return respond(call);
  }) as typeof fetch;
  return { calls, impl };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const gateway = (f: typeof fetch, timeoutMs = 500) =>
  new CulqiGateway({
    secretKey: SK,
    publicKey: PK,
    apiUrl: 'https://api.culqi.test/v2',
    fetchImpl: f,
    timeoutMs,
  });

describe('CulqiGateway.charge', () => {
  it('crea el cargo con la llave secreta, en céntimos y con la referencia en metadata', async () => {
    const f = fakeFetch(() =>
      json(201, { object: 'charge', id: 'chr_test_1', outcome: { type: 'venta_exitosa' } }),
    );
    const r = await gateway(f.impl).charge(req);
    expect(r).toEqual({ status: 'approved', chargeId: 'chr_test_1' });
    expect(f.calls).toHaveLength(1);
    const c = f.calls[0]!;
    expect(c.url).toBe('https://api.culqi.test/v2/charges');
    expect(c.method).toBe('POST');
    expect(c.headers['Authorization']).toBe(`Bearer ${SK}`);
    expect(c.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(c.body!)).toEqual({
      amount: 9_900,
      currency_code: 'PEN',
      email: 'estudiante@demo.pe',
      source_id: 'tkn_test_abc123',
      description: 'Curso Bases de datos',
      metadata: { payment_id: req.reference },
    });
  });

  it('Culqi no tiene idempotencia: no envía ninguna cabecera de idempotencia', async () => {
    const f = fakeFetch(() => json(201, { id: 'chr_test_1' }));
    await gateway(f.impl).charge(req);
    const names = Object.keys(f.calls[0]!.headers).map((h) => h.toLowerCase());
    expect(names.filter((h) => h.includes('idempot'))).toEqual([]);
  });

  it('el cuerpo enviado nunca contiene la llave secreta ni la pública', async () => {
    const f = fakeFetch(() => json(201, { id: 'chr_test_1' }));
    await gateway(f.impl).charge(req);
    expect(f.calls[0]!.body).not.toContain(SK);
    expect(f.calls[0]!.body).not.toContain(PK);
  });

  it.each([
    ['5xx', () => json(503, {})],
    ['429', () => json(429, {})],
    [
      'red caída',
      () => {
        throw new TypeError('fetch failed');
      },
    ],
  ])('%s deja el resultado desconocido y NO reintenta (una sola llamada)', async (_n, respond) => {
    const f = fakeFetch(respond);
    await expect(gateway(f.impl).charge(req)).rejects.toBeInstanceOf(GatewayUnavailableError);
    expect(f.calls).toHaveLength(1);
  });

  it('un timeout deja el resultado desconocido y NO reintenta', async () => {
    let n = 0;
    const impl = ((_u: string, init?: RequestInit) => {
      n++;
      return new Promise((_res, rej) => {
        init?.signal?.addEventListener('abort', () =>
          rej(new DOMException('timeout', 'TimeoutError')),
        );
      });
    }) as unknown as typeof fetch;
    await expect(gateway(impl, 100).charge(req)).rejects.toBeInstanceOf(GatewayUnavailableError);
    expect(n).toBe(1);
  });

  it('rechazo (4xx con tipo card_error): rechazado con el mensaje de Culqi', async () => {
    const f = fakeFetch(() =>
      json(400, {
        object: 'error',
        type: 'card_error',
        charge_id: 'chr_test_2',
        code: 'card_declined',
        decline_code: 'insufficient_funds',
        user_message: 'La tarjeta no tiene fondos suficientes.',
      }),
    );
    expect(await gateway(f.impl).charge(req)).toEqual({
      status: 'rejected',
      chargeId: 'chr_test_2',
      reason: 'La tarjeta no tiene fondos suficientes.',
    });
  });

  it('200 con action_code REVIEW exige 3DS: requires_action, no aprobado', async () => {
    const f = fakeFetch(() => json(200, { action_code: 'REVIEW', id: 'chr_test_3' }));
    expect(await gateway(f.impl).charge(req)).toEqual({
      status: 'requires_action',
      chargeId: 'chr_test_3',
      action: { type: 'three_ds' },
    });
  });

  it.each([99, 10_000_000, 0, 12.5])(
    'un monto fuera de 100…9 999 900 céntimos (%s) se rechaza sin llamar a Culqi',
    async (amountCents) => {
      const f = fakeFetch(() => json(201, { id: 'chr_x' }));
      const r = await gateway(f.impl).charge({ ...req, amountCents });
      expect(r.status).toBe('rejected');
      expect(f.calls).toHaveLength(0);
    },
  );

  it('la descripción se recorta a 80 caracteres', async () => {
    const f = fakeFetch(() => json(201, { id: 'chr_test_1' }));
    await gateway(f.impl).charge({ ...req, description: 'x'.repeat(200) });
    expect(JSON.parse(f.calls[0]!.body!).description).toHaveLength(80);
  });
});

describe('CulqiGateway.publicConfig', () => {
  it('expone solo la llave pública', () => {
    const g = gateway(fakeFetch(() => json(200, {})).impl);
    expect(g.publicConfig()).toEqual({ gateway: 'culqi', publicKey: PK });
  });
});

describe('CulqiGateway.lookup por id de cargo', () => {
  it('consulta GET /charges/{id} y devuelve su estado', async () => {
    const f = fakeFetch(() =>
      json(200, { object: 'charge', id: 'chr_test_1', metadata: { payment_id: req.reference } }),
    );
    const r = await gateway(f.impl).lookup(req.reference, { chargeId: 'chr_test_1' });
    expect(r).toEqual({ status: 'approved', chargeId: 'chr_test_1' });
    expect(f.calls[0]!.url).toBe('https://api.culqi.test/v2/charges/chr_test_1');
    expect(f.calls[0]!.method).toBe('GET');
  });

  it('un cargo que pertenece a otro pago se ignora', async () => {
    const f = fakeFetch(() => json(200, { id: 'chr_test_1', metadata: { payment_id: 'otro' } }));
    expect(await gateway(f.impl).lookup(req.reference, { chargeId: 'chr_test_1' })).toBeNull();
  });

  it('404 ⇒ null; 5xx ⇒ GatewayUnavailableError', async () => {
    expect(
      await gateway(fakeFetch(() => json(404, {})).impl).lookup(req.reference, {
        chargeId: 'chr_x',
      }),
    ).toBeNull();
    await expect(
      gateway(fakeFetch(() => json(500, {})).impl).lookup(req.reference, { chargeId: 'chr_x' }),
    ).rejects.toBeInstanceOf(GatewayUnavailableError);
  });
});
