import { createHash, randomUUID } from 'node:crypto';
import {
  GatewayUnavailableError,
  WebhookAuthError,
  type ChargeRequest,
  type ChargeResult,
  type PaymentGateway,
  type PublicGatewayConfig,
  type WebhookResolution,
} from '../../application/ports/index.js';
import { validSignature } from './webhook-signature.js';

/**
 * Pasarela falsa (pruebas y desarrollo; DA-P8). Tokens:
 * `tok_ok` aprueba; `tok_declined` rechaza; `tok_timeout` cobra pero no responde (resultado
 * desconocido, se recupera con `lookup`); `tok_unavailable` falla sin cobrar; `tok_pending` queda pendiente
 * hasta `approvePending`. Guarda su estado en memoria, así que NO es para producción.
 */
export class FakePaymentGateway implements PaymentGateway {
  readonly name = 'fake' as const;
  /** Las pruebas lo activan para simular el token de un solo uso de Culqi. */
  singleUseTokens = false;
  readonly charges = new Map<string, ChargeResult & { amountCents: number; token: string }>();
  chargeCalls = 0;
  lastRequest: ChargeRequest | undefined;
  /** Pruebas: el siguiente cobro tras 3DS lo rechaza el banco. */
  rejectNext3ds = false;

  constructor(private readonly webhookSecret = 'fake-webhook-secret') {}

  async charge(req: ChargeRequest): Promise<ChargeResult> {
    this.chargeCalls++;
    this.lastRequest = req;
    if (req.token === 'tok_3ds') {
      // Simula el flujo de Culqi: REVIEW al primer cobro; con authentication_3DS se aprueba (o rechaza).
      if (!req.authentication3DS)
        return { status: 'requires_action', chargeId: null, action: { type: 'three_ds' } };
      if (this.rejectNext3ds) {
        this.rejectNext3ds = false;
        return {
          status: 'rejected',
          chargeId: null,
          reason: 'Tu banco no aprobó la verificación.',
        };
      }
      return { status: 'approved', chargeId: `chr_${randomUUID().slice(0, 8)}` };
    }
    const existing = this.charges.get(req.reference);
    if (existing) return existing; // la referencia hace idempotente el cargo
    const base = { amountCents: req.amountCents, token: req.token };
    switch (req.token) {
      case 'tok_declined': {
        const r: ChargeResult = {
          status: 'rejected',
          chargeId: null,
          reason: 'Fondos insuficientes',
        };
        this.charges.set(req.reference, { ...r, ...base });
        return r;
      }
      case 'tok_unavailable':
        throw new GatewayUnavailableError();
      case 'tok_pending': {
        const r: ChargeResult = { status: 'pending', chargeId: `chr_${randomUUID().slice(0, 8)}` };
        this.charges.set(req.reference, { ...r, ...base });
        return r;
      }
      case 'tok_timeout': {
        this.charges.set(req.reference, {
          status: 'approved',
          chargeId: `chr_${randomUUID().slice(0, 8)}`,
          ...base,
        });
        throw new GatewayUnavailableError();
      }
      default: {
        const r: ChargeResult = { status: 'approved', chargeId: `chr_${randomUUID().slice(0, 8)}` };
        this.charges.set(req.reference, { ...r, ...base });
        return r;
      }
    }
  }

  async lookup(reference: string): Promise<ChargeResult | null> {
    const c = this.charges.get(reference);
    return c
      ? { status: c.status, chargeId: c.chargeId, ...(c.reason ? { reason: c.reason } : {}) }
      : null;
  }

  /** Prueba: la pasarela termina de procesar un cargo pendiente. */
  approvePending(reference: string) {
    const c = this.charges.get(reference);
    if (c) c.status = 'approved';
  }

  /** Pruebas: el aviso falso lleva una firma HMAC propia; luego se consulta el estado como haría Culqi. */
  async resolveWebhook(
    rawBody: Buffer,
    headers: Record<string, string | undefined>,
    opts?: { skip?: (eventId: string) => Promise<boolean> },
  ): Promise<WebhookResolution | null> {
    if (!validSignature(this.webhookSecret, rawBody, headers['x-signature']))
      throw new WebhookAuthError();
    let body: { reference?: unknown; eventId?: unknown };
    try {
      body = JSON.parse(rawBody.toString('utf8')) as typeof body;
    } catch {
      return null;
    }
    if (typeof body.reference !== 'string') return null;
    const result = await this.lookup(body.reference);
    if (!result) return null;
    const eventId =
      typeof body.eventId === 'string'
        ? body.eventId
        : `fake_${createHash('sha256').update(rawBody).digest('hex').slice(0, 24)}`;
    if (await opts?.skip?.(eventId)) return null;
    return { eventId, reference: body.reference, result };
  }

  publicConfig(): PublicGatewayConfig {
    return { gateway: 'fake', publicKey: null };
  }
}
