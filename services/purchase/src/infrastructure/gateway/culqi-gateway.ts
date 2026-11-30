import {
  GatewayUnavailableError,
  type ChargeRequest,
  type ChargeResult,
  type LookupHint,
  type PaymentGateway,
  type PublicGatewayConfig,
  type WebhookResolution,
} from '../../application/ports/index.js';
import { rejectionMessage, type CulqiErrorBody } from './culqi-messages.js';

export interface CulqiOptions {
  secretKey: string;
  publicKey: string;
  apiUrl: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/** Eventos de cargo que disparan una re-consulta; cualquier otro se ignora. */
const WEBHOOK_CHARGE_EVENTS = new Set([
  'charge.creation.succeeded',
  'charge.creation.failed',
  'charge.update.succeeded',
  'charge.capture.succeeded',
  'charge.expired',
]);

/** Rango de montos que admite Culqi (céntimos). */
export const CULQI_MIN_CENTS = 100;
export const CULQI_MAX_CENTS = 9_999_900;

interface CulqiCharge extends CulqiErrorBody {
  id?: string;
  action_code?: string;
  metadata?: { payment_id?: string };
  charge_id?: string;
}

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
  readonly singleUseTokens = true;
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
    if (status >= 200 && status < 300 && c.id) {
      // Un cargo consultado trae su desenlace en `outcome.type`: solo la venta exitosa aprueba; un
      // desenlace desconocido no aprueba ni rechaza (se sigue esperando).
      const outcome = c.outcome?.type;
      if (outcome === 'rechazada' || outcome === 'operacion_denegada')
        return { status: 'rejected', chargeId: c.id, reason: rejectionMessage(c) };
      if (outcome && outcome !== 'venta_exitosa') return { status: 'pending', chargeId: c.id };
      return { status: 'approved', chargeId: c.id };
    }
    return {
      status: 'rejected',
      chargeId: c.charge_id ?? c.id ?? null,
      reason: rejectionMessage(c),
    };
  }

  /** `antifraud_details`: nombre y apellidos del alumno (el CulqiPanel los muestra), teléfono y huella si existen. */
  private antifraud(req: ChargeRequest): { antifraud_details?: Record<string, string> } {
    const d: Record<string, string> = {};
    if (req.payer?.firstName) d['first_name'] = req.payer.firstName;
    if (req.payer?.lastName) d['last_name'] = req.payer.lastName;
    if (req.payer?.phone) d['phone_number'] = req.payer.phone;
    if (req.deviceId) d['device_finger_print_id'] = req.deviceId;
    return Object.keys(d).length > 0 ? { antifraud_details: d } : {};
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
      // Tras el 3DS el MISMO token se reenvía con lo que devolvió Culqi3DS (demos oficiales de Culqi).
      ...(req.authentication3DS ? { authentication_3DS: req.authentication3DS } : {}),
      ...this.antifraud(req),
    });
    return this.toResult(status, json);
  }

  async lookup(reference: string, hint?: LookupHint): Promise<ChargeResult | null> {
    if (hint?.chargeId) {
      const { status, json } = await this.call(
        'GET',
        `/charges/${encodeURIComponent(hint.chargeId)}`,
      );
      if (status === 404) return null;
      if (json.metadata?.payment_id !== reference) return null;
      return this.toResult(status, json);
    }
    // Sin id: Culqi no filtra la lista por metadata, así que se acota por monto y ventana de fechas
    // alrededor de la creación del pago y se compara `metadata.payment_id`. Solo consulta: nunca cobra.
    if (!hint?.amountCents || !hint.createdAt) return null;
    const from = Math.floor(hint.createdAt.getTime() / 1000) - 300;
    const to = Math.floor(hint.createdAt.getTime() / 1000) + 24 * 3600;
    const qs = new URLSearchParams({
      amount: String(hint.amountCents),
      creation_date_from: String(from),
      creation_date_to: String(to),
      limit: '100',
    });
    const { status, json } = await this.call('GET', `/charges?${qs}`);
    if (status < 200 || status >= 300) return null;
    const list = (json as { data?: CulqiCharge[] }).data ?? [];
    const found = list.find((c) => c.metadata?.payment_id === reference);
    return found ? this.toResult(200, found) : null;
  }

  /**
   * Culqi NO firma sus avisos (docs/culqi-referencia.md §4): el cuerpo no se cree. Solo se toma de él
   * el id del cargo (un puntero) y se re-consulta `GET /charges/{id}` con la llave secreta; el pago
   * afectado (`metadata.payment_id`) y su estado salen de esa respuesta, nunca del aviso.
   */
  async resolveWebhook(
    rawBody: Buffer,
    _headers: Record<string, string | undefined>,
    opts?: { skip?: (eventId: string) => Promise<boolean> },
  ): Promise<WebhookResolution | null> {
    let evt: { id?: unknown; type?: unknown; data?: unknown };
    try {
      evt = JSON.parse(rawBody.toString('utf8')) as typeof evt;
    } catch {
      return null;
    }
    if (!evt || typeof evt !== 'object' || Array.isArray(evt)) return null;
    if (typeof evt.id !== 'string' || !evt.id) return null;
    if (typeof evt.type !== 'string' || !WEBHOOK_CHARGE_EVENTS.has(evt.type)) return null;
    // `data` es un string JSON con el recurso (también se tolera un objeto).
    let data: unknown = evt.data;
    if (typeof data === 'string') {
      try {
        data = JSON.parse(data);
      } catch {
        return null;
      }
    }
    // El cargo viene en `data.id` (cargo) o en `data.chargeId` (error de cargo denegado).
    const d = data as { id?: unknown; chargeId?: unknown } | null;
    const chargeId = d?.id ?? d?.chargeId;
    if (typeof chargeId !== 'string' || !/^chr_[A-Za-z0-9_]+$/.test(chargeId)) return null;
    if (await opts?.skip?.(evt.id)) return null;

    const { status, json } = await this.call('GET', `/charges/${encodeURIComponent(chargeId)}`);
    if (status < 200 || status >= 300) return null; // 404: aviso inventado o cargo ajeno
    const reference = json.metadata?.payment_id;
    if (typeof reference !== 'string' || !reference) return null;
    return { eventId: evt.id, reference, result: this.toResult(status, json) };
  }

  publicConfig(): PublicGatewayConfig {
    return { gateway: 'culqi', publicKey: this.o.publicKey };
  }
}
