import {
  GatewayUnavailableError,
  WebhookAuthError,
  type ChargeRequest,
  type ChargeResult,
  type PaymentGateway,
} from '../../application/ports/index.js';
import { validSignature } from './webhook-signature.js';

export interface CulqiOptions {
  secretKey: string;
  apiUrl: string;
  webhookSecret: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface CulqiCharge {
  id?: string;
  outcome?: { type?: string; user_message?: string; merchant_message?: string };
  user_message?: string;
  merchant_message?: string;
  metadata?: { reference?: string };
}

/**
 * Adaptador de Culqi (ADR-005, modo integración). Sin SDK: `fetch` con tiempo máximo. Las llaves
 * vienen de variables de entorno; nunca se registran. Un fallo de red, un timeout o un 5xx dejan el
 * resultado desconocido (`GatewayUnavailableError`) y el pago se concilia después.
 *
 * Pendiente de verificar con llaves de integración reales: el filtro por referencia de `lookup` y el
 * mecanismo de autenticación de los avisos (aquí, HMAC con `PAYMENT_WEBHOOK_SECRET`).
 */
export class CulqiGateway implements PaymentGateway {
  readonly name = 'culqi' as const;
  private readonly f: typeof fetch;
  private readonly timeoutMs: number;

  constructor(private readonly o: CulqiOptions) {
    this.f = o.fetchImpl ?? fetch;
    this.timeoutMs = o.timeoutMs ?? 8_000;
  }

  private async call(method: 'GET' | 'POST', path: string, body?: unknown) {
    try {
      const res = await this.f(`${this.o.apiUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.o.secretKey}`,
          'Content-Type': 'application/json',
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (res.status >= 500 || res.status === 429) throw new GatewayUnavailableError();
      const json = (await res.json().catch(() => ({}))) as unknown;
      return { status: res.status, json };
    } catch (err) {
      if (err instanceof GatewayUnavailableError) throw err;
      throw new GatewayUnavailableError();
    }
  }

  private toResult(status: number, c: CulqiCharge): ChargeResult {
    if (status >= 200 && status < 300 && c.id) {
      return { status: 'approved', chargeId: c.id };
    }
    const reason =
      c.user_message ?? c.outcome?.user_message ?? 'La tarjeta o el medio de pago fue rechazado';
    return { status: 'rejected', chargeId: c.id ?? null, reason };
  }

  async charge(req: ChargeRequest): Promise<ChargeResult> {
    const { status, json } = await this.call('POST', '/charges', {
      amount: req.amountCents,
      currency_code: req.currency,
      email: req.email,
      source_id: req.token,
      description: req.description,
      metadata: { reference: req.reference },
    });
    return this.toResult(status, json as CulqiCharge);
  }

  async lookup(reference: string): Promise<ChargeResult | null> {
    const { status, json } = await this.call(
      'GET',
      `/charges?reference=${encodeURIComponent(reference)}`,
    );
    if (status === 404) return null;
    const list = (json as { data?: CulqiCharge[] }).data ?? [];
    const found = list.find((c) => c.metadata?.reference === reference);
    return found ? this.toResult(200, found) : null;
  }

  verifyWebhook(rawBody: Buffer, headers: Record<string, string | undefined>) {
    if (!validSignature(this.o.webhookSecret, rawBody, headers['x-signature']))
      throw new WebhookAuthError();
    try {
      const body = JSON.parse(rawBody.toString('utf8')) as {
        data?: { metadata?: { reference?: unknown } };
        reference?: unknown;
      };
      const ref = body.data?.metadata?.reference ?? body.reference;
      return typeof ref === 'string' ? { reference: ref } : null;
    } catch {
      return null;
    }
  }
}
