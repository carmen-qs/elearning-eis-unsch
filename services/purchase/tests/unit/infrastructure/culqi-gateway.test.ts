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

  it('rechazo (4xx con tipo card_error): rechazado con un mensaje en español por código', async () => {
    const f = fakeFetch(() =>
      json(400, {
        object: 'error',
        type: 'card_error',
        charge_id: 'chr_test_2',
        code: 'card_declined',
        decline_code: 'insufficient_funds',
        user_message: 'Insufficient funds (texto de Culqi, no se muestra)',
        merchant_message: 'detalle interno',
      }),
    );
    const r = await gateway(f.impl).charge(req);
    expect(r).toMatchObject({ status: 'rejected', chargeId: 'chr_test_2' });
    expect(r.reason).toMatch(/fondos/i);
    expect(r.reason).not.toMatch(/Insufficient|interno|texto de Culqi/);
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

describe('CulqiGateway.lookup por listado acotado (sin id conocido)', () => {
  const createdAt = new Date('2026-12-01T12:00:00Z');
  const hint = { amountCents: 9_900, createdAt };

  it('lista por monto y ventana de fechas y elige el cargo cuya metadata.payment_id coincide', async () => {
    const f = fakeFetch(() =>
      json(200, {
        data: [
          { id: 'chr_otro', metadata: { payment_id: 'otro-pago' } },
          { id: 'chr_mio', metadata: { payment_id: req.reference } },
        ],
      }),
    );
    const r = await gateway(f.impl).lookup(req.reference, hint);
    expect(r).toEqual({ status: 'approved', chargeId: 'chr_mio' });
    const u = new URL(f.calls[0]!.url);
    expect(u.pathname).toBe('/v2/charges');
    expect(f.calls[0]!.method).toBe('GET');
    expect(u.searchParams.get('amount')).toBe('9900');
    const from = Number(u.searchParams.get('creation_date_from'));
    const to = Number(u.searchParams.get('creation_date_to'));
    expect(from).toBeLessThanOrEqual(createdAt.getTime() / 1000);
    expect(to).toBeGreaterThan(createdAt.getTime() / 1000);
    expect(to - from).toBeLessThan(2 * 24 * 3600); // acotado, no el historial completo
  });

  it('si ningún cargo coincide devuelve null (no se cobra: se sigue esperando)', async () => {
    const f = fakeFetch(() =>
      json(200, { data: [{ id: 'chr_x', metadata: { payment_id: 'otro' } }] }),
    );
    expect(await gateway(f.impl).lookup(req.reference, hint)).toBeNull();
  });

  it('sin pistas suficientes no consulta nada', async () => {
    const f = fakeFetch(() => json(200, { data: [] }));
    expect(await gateway(f.impl).lookup(req.reference)).toBeNull();
    expect(f.calls).toHaveLength(0);
  });

  it('5xx al consultar ⇒ GatewayUnavailableError (sigue pendiente)', async () => {
    const f = fakeFetch(() => json(503, {}));
    await expect(gateway(f.impl).lookup(req.reference, hint)).rejects.toBeInstanceOf(
      GatewayUnavailableError,
    );
  });
});

describe('CulqiGateway.resolveWebhook (aviso sin firma: se re-consulta)', () => {
  const event = (over: Record<string, unknown> = {}, charge: Record<string, unknown> = {}) =>
    Buffer.from(
      JSON.stringify({
        object: 'event',
        id: 'evt_test_1',
        type: 'charge.creation.succeeded',
        creation_date: 1_700_000_000,
        // `data` llega como string JSON con el recurso (puede mentir: no se cree).
        data: JSON.stringify({ id: 'chr_test_1', metadata: { payment_id: 'MENTIRA' }, ...charge }),
        ...over,
      }),
    );
  const real = {
    object: 'charge',
    id: 'chr_test_1',
    outcome: { type: 'venta_exitosa' },
    metadata: { payment_id: req.reference },
  };

  it('toma solo el id del cargo del aviso, lo consulta con la llave secreta y usa la respuesta de Culqi', async () => {
    const f = fakeFetch(() => json(200, real));
    const r = await gateway(f.impl).resolveWebhook(event(), {});
    expect(r).toEqual({
      eventId: 'evt_test_1',
      reference: req.reference, // viene de la respuesta de Culqi, no del aviso ("MENTIRA")
      result: { status: 'approved', chargeId: 'chr_test_1' },
    });
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]!.url).toBe('https://api.culqi.test/v2/charges/chr_test_1');
    expect(f.calls[0]!.method).toBe('GET');
    expect(f.calls[0]!.headers['Authorization']).toBe(`Bearer ${SK}`);
  });

  it('un cargo denegado tal como lo devuelve Culqi (operacion_denegada + outcome.decline_code) se rechaza con mensaje en español', async () => {
    const f = fakeFetch(() =>
      json(200, {
        object: 'charge',
        id: 'chr_test_1',
        paid: false,
        outcome: {
          type: 'operacion_denegada',
          code: 'DNGE0015',
          decline_code: 'insufficient_funds',
          user_message: 'Su tarjeta no tiene fondos suficientes (texto de Culqi)',
        },
        metadata: { payment_id: req.reference },
      }),
    );
    const r = await gateway(f.impl).resolveWebhook(event({ type: 'charge.creation.failed' }), {});
    expect(r?.result.status).toBe('rejected');
    expect(r?.result.reason).toMatch(/fondos/i);
    expect(r?.result.reason).not.toMatch(/texto de Culqi/);
  });

  it('charge.creation.failed (forma real): el puntero llega como data.chargeId', async () => {
    const f = fakeFetch(() =>
      json(200, {
        ...real,
        outcome: { type: 'operacion_denegada', decline_code: 'insufficient_funds' },
      }),
    );
    const body = event({
      type: 'charge.creation.failed',
      data: JSON.stringify({
        object: 'error',
        type: 'card_error',
        chargeId: 'chr_test_1',
        code: 'card_declined',
        declineCode: 'insufficient_funds',
        merchantMessage: 'detalle interno',
        userMessage: 'texto de Culqi',
      }),
    });
    const r = await gateway(f.impl).resolveWebhook(body, {});
    expect(r?.reference).toBe(req.reference);
    expect(r?.result.status).toBe('rejected');
    expect(f.calls[0]!.url).toBe('https://api.culqi.test/v2/charges/chr_test_1');
  });

  it('un cargo exitoso con paid:false (capture nulo) sigue siendo aprobado: manda outcome.type', async () => {
    const f = fakeFetch(() => json(200, { ...real, paid: false, capture: null }));
    expect((await gateway(f.impl).resolveWebhook(event(), {}))?.result.status).toBe('approved');
  });

  it('el estado sale de Culqi aunque el aviso diga "exitoso"', async () => {
    const rejected = fakeFetch(() =>
      json(200, { ...real, outcome: { type: 'rechazada' }, decline_code: 'insufficient_funds' }),
    );
    const r1 = await gateway(rejected.impl).resolveWebhook(event(), {});
    expect(r1?.result.status).toBe('rejected');
    expect(r1?.result.reason).toMatch(/fondos/i);
    const other = fakeFetch(() => json(200, { ...real, outcome: { type: 'en_revision' } }));
    expect((await gateway(other.impl).resolveWebhook(event(), {}))?.result.status).toBe('pending');
  });

  it.each([
    ['cuerpo que no es JSON', Buffer.from('no json')],
    ['tipo de evento no soportado', event({ type: 'customer.creation.succeeded' })],
    ['data que no es JSON', event({ data: 'basura' })],
    ['data sin id de cargo', event({ data: JSON.stringify({ nombre: 'x' }) })],
    ['id que no es de cargo', event({ data: JSON.stringify({ id: 'tkn_1' }) })],
    ['evento sin id', event({ id: undefined })],
  ])('%s ⇒ null y no se consulta nada', async (_n, body) => {
    const f = fakeFetch(() => json(200, real));
    expect(await gateway(f.impl).resolveWebhook(body, {})).toBeNull();
    expect(f.calls).toHaveLength(0);
  });

  it('cargo inexistente (aviso inventado) o de otra plataforma ⇒ null', async () => {
    expect(
      await gateway(fakeFetch(() => json(404, {})).impl).resolveWebhook(event(), {}),
    ).toBeNull();
    const sinMeta = fakeFetch(() => json(200, { object: 'charge', id: 'chr_test_1' }));
    expect(await gateway(sinMeta.impl).resolveWebhook(event(), {})).toBeNull();
  });

  it('si Culqi no responde lanza GatewayUnavailableError (el pago sigue pendiente)', async () => {
    const f = fakeFetch(() => json(503, {}));
    await expect(gateway(f.impl).resolveWebhook(event(), {})).rejects.toBeInstanceOf(
      GatewayUnavailableError,
    );
  });

  it('un evento ya procesado no vuelve a consultar a Culqi', async () => {
    const f = fakeFetch(() => json(200, real));
    const skip = async (id: string) => id === 'evt_test_1';
    expect(await gateway(f.impl).resolveWebhook(event(), {}, { skip })).toBeNull();
    expect(f.calls).toHaveLength(0);
  });
});

describe('CulqiGateway.charge con 3DS', () => {
  it('reenvía el mismo token con authentication_3DS tal como lo devolvió Culqi3DS y el id de dispositivo', async () => {
    const f = fakeFetch(() => json(201, { object: 'charge', id: 'chr_test_3ds' }));
    const params = { eci: '05', xid: 'abc', cavv: 'def', protocolVersion: '2.2.0' };
    const r = await gateway(f.impl).charge({
      ...req,
      authentication3DS: params,
      deviceId: 'dev_123',
    });
    expect(r).toEqual({ status: 'approved', chargeId: 'chr_test_3ds' });
    const body = JSON.parse(f.calls[0]!.body!);
    expect(body.source_id).toBe(req.token);
    expect(body.authentication_3DS).toEqual(params);
    expect(body.antifraud_details).toEqual({ device_finger_print_id: 'dev_123' });
  });

  it('sin 3DS no envía authentication_3DS ni antifraud_details', async () => {
    const f = fakeFetch(() => json(201, { id: 'chr_x' }));
    await gateway(f.impl).charge(req);
    const body = JSON.parse(f.calls[0]!.body!);
    expect(body).not.toHaveProperty('authentication_3DS');
    expect(body).not.toHaveProperty('antifraud_details');
  });
});

describe('CulqiGateway.charge: antifraud_details con los datos del alumno', () => {
  const payer = { firstName: 'Luis Alberto', lastName: 'Ramos Ccoicca' };

  it('envía first_name y last_name (y phone_number si existe) para que el CulqiPanel muestre el nombre real', async () => {
    const f = fakeFetch(() => json(201, { id: 'chr_x' }));
    await gateway(f.impl).charge({ ...req, payer: { ...payer, phone: '987654321' } });
    expect(JSON.parse(f.calls[0]!.body!).antifraud_details).toEqual({
      first_name: 'Luis Alberto',
      last_name: 'Ramos Ccoicca',
      phone_number: '987654321',
    });
  });

  it('sin teléfono no envía phone_number; se combina con la huella del dispositivo', async () => {
    const f = fakeFetch(() => json(201, { id: 'chr_x' }));
    await gateway(f.impl).charge({ ...req, payer, deviceId: 'dev_1' });
    expect(JSON.parse(f.calls[0]!.body!).antifraud_details).toEqual({
      first_name: 'Luis Alberto',
      last_name: 'Ramos Ccoicca',
      device_finger_print_id: 'dev_1',
    });
  });

  it('con un solo nombre envía solo first_name', async () => {
    const f = fakeFetch(() => json(201, { id: 'chr_x' }));
    await gateway(f.impl).charge({ ...req, payer: { firstName: 'Madonna' } });
    expect(JSON.parse(f.calls[0]!.body!).antifraud_details).toEqual({ first_name: 'Madonna' });
  });

  it('sin datos del alumno no envía antifraud_details', async () => {
    const f = fakeFetch(() => json(201, { id: 'chr_x' }));
    await gateway(f.impl).charge(req);
    expect(JSON.parse(f.calls[0]!.body!)).not.toHaveProperty('antifraud_details');
  });
});
