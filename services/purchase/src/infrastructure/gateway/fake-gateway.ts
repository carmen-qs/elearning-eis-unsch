import { randomUUID } from 'node:crypto';
import {
  GatewayUnavailableError,
  WebhookAuthError,
  type ChargeRequest,
  type ChargeResult,
  type PaymentGateway,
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
  readonly charges = new Map<string, ChargeResult & { amountCents: number; token: string }>();
  chargeCalls = 0;

  constructor(private readonly webhookSecret = 'fake-webhook-secret') {}

  async charge(req: ChargeRequest): Promise<ChargeResult> {
    this.chargeCalls++;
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

  verifyWebhook(rawBody: Buffer, headers: Record<string, string | undefined>) {
    if (!validSignature(this.webhookSecret, rawBody, headers['x-signature']))
      throw new WebhookAuthError();
    try {
      const body = JSON.parse(rawBody.toString('utf8')) as { reference?: unknown };
      return typeof body.reference === 'string' ? { reference: body.reference } : null;
    } catch {
      return null;
    }
  }
}
