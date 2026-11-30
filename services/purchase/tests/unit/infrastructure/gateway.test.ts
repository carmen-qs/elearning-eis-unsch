import { describe, expect, it } from 'vitest';
import { GatewayUnavailableError, WebhookAuthError } from '../../../src/application/ports/index.js';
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
  it('webhook: firma propia de pruebas y consulta del estado', async () => {
    const g = new FakePaymentGateway('secreto');
    await g.charge({ ...req, reference: 'abc' });
    const body = Buffer.from(JSON.stringify({ reference: 'abc', eventId: 'evt_1' }));
    expect(await g.resolveWebhook(body, { 'x-signature': signBody('secreto', body) })).toEqual({
      eventId: 'evt_1',
      reference: 'abc',
      result: { status: 'approved', chargeId: expect.stringMatching(/^chr_/) },
    });
    const unknown = Buffer.from(JSON.stringify({ reference: 'no-existe' }));
    expect(
      await g.resolveWebhook(unknown, { 'x-signature': signBody('secreto', unknown) }),
    ).toBeNull();
    const bad = Buffer.from('no json');
    expect(await g.resolveWebhook(bad, { 'x-signature': signBody('secreto', bad) })).toBeNull();
    await expect(g.resolveWebhook(body, { 'x-signature': 'x' })).rejects.toBeInstanceOf(
      WebhookAuthError,
    );
    await expect(g.resolveWebhook(body, {})).rejects.toBeInstanceOf(WebhookAuthError);
  });
  it('publicConfig no expone llave', () => {
    expect(new FakePaymentGateway().publicConfig()).toEqual({ gateway: 'fake', publicKey: null });
  });
});
