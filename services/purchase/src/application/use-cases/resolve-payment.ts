import { randomUUID } from 'node:crypto';
import {
  GatewayUnavailableError,
  type AppLogger,
  type ChargeResult,
  type Clock,
  type PaymentGateway,
  type PaymentRecord,
  type Tx,
  type PurchaseReader,
  type UnitOfWork,
} from '../ports/index.js';
import {
  PAYMENT_EXPIRY_MS,
  THREE_DS_EXPIRY_MS,
  settlePaidInTx,
  settleRejectedInTx,
} from '../settle-payment.js';

export interface ResolveDeps {
  uow: UnitOfWork;
  reader: PurchaseReader;
  gateway: PaymentGateway;
  clock: Clock;
  logger: AppLogger;
  kick?: () => void;
}

export type ResolveOutcome =
  'paid' | 'rejected' | 'expired' | 'still_pending' | 'already_final' | 'unknown';

/**
 * Resuelve un pago pendiente consultando el cargo en la pasarela por su referencia (ADR-017).
 * Lo usan el reconciliador periódico y el webhook; el estado nunca se toma del aviso.
 */
export class ResolvePaymentUseCase {
  constructor(private readonly d: ResolveDeps) {}

  async execute(paymentId: string, requestId = randomUUID()): Promise<ResolveOutcome> {
    const { reader, gateway } = this.d;
    const payment = await reader.getPaymentById(paymentId);
    if (!payment) return 'unknown';
    if (payment.status !== 'PENDING') return 'already_final';

    let result;
    try {
      result = await gateway.lookup(paymentId, {
        chargeId: payment.gatewayChargeId,
        amountCents: payment.amountCents,
        createdAt: payment.createdAt,
      });
    } catch (err) {
      if (err instanceof GatewayUnavailableError) return 'still_pending';
      throw err;
    }
    return this.apply(payment, result, requestId);
  }

  /**
   * Aplica a un pago pendiente lo que la pasarela respondió (nunca lo que dijo un aviso). Con `eventId`,
   * el aviso se registra en la MISMA transacción que cierra el pago: un aviso repetido no tiene efectos.
   */
  private async apply(
    payment: PaymentRecord,
    result: ChargeResult | null,
    requestId: string,
    eventId?: string,
  ): Promise<ResolveOutcome> {
    const { uow, clock } = this.d;
    const paymentId = payment.id;
    const now = clock.now();
    /** `false` si el aviso ya se había registrado (otra instancia lo procesó): no se hace nada. */
    const first = (tx: Tx) =>
      eventId ? tx.gatewayEvents.register(eventId, paymentId, 'processed') : Promise.resolve(true);

    if (result === null || result.status === 'pending' || result.status === 'requires_action') {
      // Sin cargo tras 24 h (o 15 min si esperaba un 3DS que nadie completó): caduca y libera el cupón.
      const limit = payment.threeDsRequired ? THREE_DS_EXPIRY_MS : PAYMENT_EXPIRY_MS;
      if (now.getTime() - payment.createdAt.getTime() >= limit) {
        await uow.run(async (tx) => {
          if (!(await first(tx))) return;
          await settleRejectedInTx(
            tx,
            paymentId,
            'EXPIRED',
            payment.threeDsRequired
              ? 'No se completó la verificación con tu banco a tiempo. Intenta de nuevo.'
              : 'El pago no se completó a tiempo',
            now,
          );
        });
        return 'expired';
      }
      if (eventId) await uow.run((tx) => first(tx));
      return 'still_pending';
    }
    if (result.status === 'approved') {
      const changed = await uow.run(async (tx) => {
        if (!(await first(tx))) return false;
        await settlePaidInTx(
          tx,
          paymentId,
          { userId: payment.userId, courseId: payment.courseId },
          result.chargeId,
          requestId,
          now,
        );
        return true;
      });
      if (changed) this.d.kick?.();
      return 'paid';
    }
    await uow.run(async (tx) => {
      if (!(await first(tx))) return;
      await settleRejectedInTx(
        tx,
        paymentId,
        'REJECTED',
        result.reason ?? 'La pasarela no aprobó el cargo',
        now,
      );
    });
    return 'rejected';
  }

  /** Un lote de pagos pendientes con más de `minAgeMs`. */
  async reconcileBatch(
    minAgeMs: number,
    limit = 50,
  ): Promise<{ checked: number; resolved: number }> {
    const { uow, clock, logger } = this.d;
    const ids = await uow.run((tx) =>
      tx.payments.claimPendingIds(new Date(clock.now().getTime() - minAgeMs), limit),
    );
    let resolved = 0;
    for (const id of ids) {
      try {
        const r = await this.execute(id);
        if (r === 'paid' || r === 'rejected' || r === 'expired') resolved++;
      } catch (err) {
        logger.warn(
          { paymentId: id, err: String(err) },
          'reconciliador: no se pudo resolver el pago',
        );
      }
    }
    return { checked: ids.length, resolved };
  }

  /**
   * Webhook: el adaptador ya contrastó el aviso con la pasarela (Culqi no firma sus avisos), así que
   * solo se actúa sobre esa respuesta. `ignored` si el aviso no sirve, es repetido o no es de un pago
   * nuestro. Si la pasarela no responde, lanza `GatewayUnavailableError` (el aviso no se registra y
   * podrá reprocesarse; el reconciliador también cierra el pago).
   */
  async handleWebhook(
    rawBody: Buffer,
    headers: Record<string, string | undefined>,
  ): Promise<'processed' | 'ignored'> {
    const { reader, gateway, uow } = this.d;
    const resolution = await gateway.resolveWebhook(rawBody, headers, {
      skip: (eventId) => reader.hasProcessedGatewayEvent(eventId),
    });
    if (!resolution) return 'ignored';
    const payment = await reader.getPaymentById(resolution.reference);
    if (!payment) {
      await uow.run((tx) => tx.gatewayEvents.register(resolution.eventId, null, 'ignored'));
      return 'ignored';
    }
    if (payment.status !== 'PENDING') {
      await uow.run((tx) => tx.gatewayEvents.register(resolution.eventId, payment.id, 'processed'));
      return 'processed';
    }
    await this.apply(payment, resolution.result, randomUUID(), resolution.eventId);
    return 'processed';
  }
}
