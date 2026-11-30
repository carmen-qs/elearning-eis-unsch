import {
  GatewayUnavailableError,
  type ChargeRequest,
  type ChargeResult,
  type LookupHint,
  type PaymentGateway,
  type PublicGatewayConfig,
  type WebhookResolution,
} from '../../application/ports/index.js';

export interface CulqiOptions {
  secretKey: string;
  publicKey: string;
  apiUrl: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/** Rango de montos que admite Culqi (céntimos). */
export const CULQI_MIN_CENTS = 100;
export const CULQI_MAX_CENTS = 9_999_900;

interface CulqiCharge {
  id?: string;
  action_code?: string;
  metadata?: { payment_id?: string };
  outcome?: { type?: string; user_message?: string };
  user_message?: string;
  merchant_message?: string;
  charge_id?: string;
}

const GENERIC_REJECTION = 'La tarjeta o el medio de pago fue rechazado. Prueba con otro.';

/**
 * Adaptador de Culqi (ADR-020). Sin SDK: `fetch` con tiempo máximo. Las llaves vienen de variables de
 * entorno y nunca se registran ni se envían en un cuerpo.
 *
 * Culqi NO tiene idempotencia nativa: este adaptador jamás reintenta un cargo. Un fallo de red, un
 * timeout, un 429 o un 5xx dejan el resultado desconocido (`GatewayUnavailableError`) y el pago se
 * concilia consultando, nunca cobrando otra vez. La referencia (id del pago) viaja en `metadata`.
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
      const json = (await res.json().catch(() => ({}))) as CulqiCharge;
      return { status: res.status, json };
    } catch (err) {
      if (err instanceof GatewayUnavailableError) throw err;
      throw new GatewayUnavailableError();
    }
  }

  private toResult(status: number, c: CulqiCharge): ChargeResult {
    if (status === 200 && c.action_code === 'REVIEW') {
      return { status: 'requires_action', chargeId: c.id ?? null, action: { type: 'three_ds' } };
    }
    if (status >= 200 && status < 300 && c.id) return { status: 'approved', chargeId: c.id };
    return {
      status: 'rejected',
      chargeId: c.charge_id ?? c.id ?? null,
      reason: c.user_message ?? c.outcome?.user_message ?? GENERIC_REJECTION,
    };
  }

  async charge(req: ChargeRequest): Promise<ChargeResult> {
    if (
      !Number.isInteger(req.amountCents) ||
      req.amountCents < CULQI_MIN_CENTS ||
      req.amountCents > CULQI_MAX_CENTS
    ) {
      return {
        status: 'rejected',
        chargeId: null,
        reason: 'El monto no es válido para el pago en línea.',
      };
    }
    const { status, json } = await this.call('POST', '/charges', {
      amount: req.amountCents,
      currency_code: req.currency,
      email: req.email,
      source_id: req.token,
      description: req.description.slice(0, 80),
      metadata: { payment_id: req.reference },
    });
    return this.toResult(status, json);
  }

  async lookup(reference: string, hint?: LookupHint): Promise<ChargeResult | null> {
    // Culqi no filtra la lista por metadata: solo se consulta directo cuando ya se conoce el id.
    if (!hint?.chargeId) return null;
    const { status, json } = await this.call(
      'GET',
      `/charges/${encodeURIComponent(hint.chargeId)}`,
    );
    if (status === 404) return null;
    if (json.metadata?.payment_id !== reference) return null;
    return this.toResult(status, json);
  }

  /** Pendiente (historia US6): hasta entonces los avisos se ignoran; el reconciliador concilia. */
  async resolveWebhook(): Promise<WebhookResolution | null> {
    return null;
  }

  publicConfig(): PublicGatewayConfig {
    return { gateway: 'culqi', publicKey: this.o.publicKey };
  }
}
