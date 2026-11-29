import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GatewayUnavailableError, WebhookAuthError } from '../../../src/application/ports/index.js';
import { CulqiGateway } from '../../../src/infrastructure/gateway/culqi-gateway.js';
import { FakePaymentGateway } from '../../../src/infrastructure/gateway/fake-gateway.js';
import { signBody } from '../../../src/infrastructure/gateway/webhook-signature.js';

const req = {
  reference: 'ref-1',
  amountCents: 5_000,
  currency: 'PEN' as const,
  token: 'tok_ok',
  email: 'a@b.pe',
  description: 'Curso',
};

describe('FakePaymentGateway', () => {
  it('aprueba, rechaza y es idempotente por referencia', async () => {
    const g = new FakePaymentGateway();
    expect((await g.charge(req)).status).toBe('approved');
    expect((await g.charge(req)).status).toBe('approved');
    expect((await g.charge({ ...req, reference: 'r2', token: 'tok_declined' })).reason).toBe(
      'Fondos insuficientes',
    );
  });
  it('tok_timeout cobra pero no responde; lookup lo recupera', async () => {
    const g = new FakePaymentGateway();
    await expect(g.charge({ ...req, token: 'tok_timeout' })).rejects.toBeInstanceOf(
      GatewayUnavailableError,
    );
    expect((await g.lookup('ref-1'))?.status).toBe('approved');
    expect(await g.lookup('otra')).toBeNull();
  });
  it('tok_unavailable no cobra', async () => {
    const g = new FakePaymentGateway();
    await expect(g.charge({ ...req, token: 'tok_unavailable' })).rejects.toBeInstanceOf(
      GatewayUnavailableError,
    );
    expect(await g.lookup('ref-1')).toBeNull();
  });
  it('tok_pending queda pendiente hasta aprobarse', async () => {
    const g = new FakePaymentGateway();
    expect((await g.charge({ ...req, token: 'tok_pending' })).status).toBe('pending');
    g.approvePending('ref-1');
    expect((await g.lookup('ref-1'))?.status).toBe('approved');
  });
  it('autentica el webhook por firma', () => {
    const g = new FakePaymentGateway('secreto');
    const body = Buffer.from(JSON.stringify({ reference: 'abc' }));
    expect(g.verifyWebhook(body, { 'x-signature': signBody('secreto', body) })).toEqual({
      reference: 'abc',
    });
    expect(
      g.verifyWebhook(Buffer.from('no json'), {
        'x-signature': signBody('secreto', Buffer.from('no json')),
      }),
    ).toBeNull();
    expect(() => g.verifyWebhook(body, { 'x-signature': 'x' })).toThrow(WebhookAuthError);
    expect(() => g.verifyWebhook(body, {})).toThrow(WebhookAuthError);
  });
});

describe('CulqiGateway (servidor HTTP simulado, sin credenciales reales)', () => {
  let server: Server;
  let url: string;
  let mode: 'ok' | 'declined' | 'down' | 'slow' = 'ok';
  let lastAuth = '';

  beforeAll(async () => {
    server = createServer((rq, rs) => {
      lastAuth = String(rq.headers.authorization);
      const send = (code: number, body: unknown) => {
        rs.writeHead(code, { 'Content-Type': 'application/json' });
        rs.end(JSON.stringify(body));
      };
      if (mode === 'down') return send(503, {});
      if (mode === 'slow') return; // nunca responde
      if (rq.method === 'GET')
        return send(200, { data: [{ id: 'chr_1', metadata: { reference: 'ref-1' } }] });
      if (mode === 'declined') return send(400, { user_message: 'Tarjeta sin fondos' });
      send(201, { id: 'chr_1', outcome: { type: 'venta_exitosa' } });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v2`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  const gw = (timeoutMs = 500) =>
    new CulqiGateway({
      secretKey: 'sk_test_marcador',
      apiUrl: url,
      webhookSecret: 'wh',
      timeoutMs,
    });

  it('cobro aprobado y rechazado con el motivo', async () => {
    mode = 'ok';
    expect(await gw().charge(req)).toEqual({ status: 'approved', chargeId: 'chr_1' });
    expect(lastAuth).toBe('Bearer sk_test_marcador');
    mode = 'declined';
    expect(await gw().charge(req)).toMatchObject({
      status: 'rejected',
      reason: 'Tarjeta sin fondos',
    });
  });
  it('5xx y timeout dejan el resultado desconocido', async () => {
    mode = 'down';
    await expect(gw().charge(req)).rejects.toBeInstanceOf(GatewayUnavailableError);
    mode = 'slow';
    await expect(gw(150).charge(req)).rejects.toBeInstanceOf(GatewayUnavailableError);
  });
  it('lookup encuentra el cargo por referencia', async () => {
    mode = 'ok';
    expect(await gw().lookup('ref-1')).toEqual({ status: 'approved', chargeId: 'chr_1' });
    expect(await gw().lookup('otra')).toBeNull();
  });
  it('webhook: firma válida e inválida', () => {
    const body = Buffer.from(JSON.stringify({ data: { metadata: { reference: 'ref-9' } } }));
    expect(gw().verifyWebhook(body, { 'x-signature': `sha256=${signBody('wh', body)}` })).toEqual({
      reference: 'ref-9',
    });
    expect(() => gw().verifyWebhook(body, { 'x-signature': 'sha256=00' })).toThrow(
      WebhookAuthError,
    );
  });
});
