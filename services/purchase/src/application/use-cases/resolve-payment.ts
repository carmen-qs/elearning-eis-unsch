import { randomUUID } from 'node:crypto';
import {
  GatewayUnavailableError,
  type AppLogger,
  type ChargeResult,
  type Clock,
  type PaymentGateway,
  type PaymentRecord,
  type PurchaseReader,
  type UnitOfWork,
} from '../ports/index.js';
import { PAYMENT_EXPIRY_MS, settlePaidInTx, settleRejectedInTx } from '../settle-payment.js';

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
      result = await gateway.lookup(paymentId, { chargeId: payment.gatewayChargeId });
    } catch (err) {
      if (err instanceof GatewayUnavailableError) return 'still_pending';
      throw err;
    }
    return this.apply(payment, result, requestId);
  }

  /** Aplica a un pago pendiente lo que la pasarela respondió (nunca lo que dijo un aviso). */
  private async apply(
    payment: PaymentRecord,
    result: ChargeResult | null,
    requestId: string,
  ): Promise<ResolveOutcome> {
    const { uow, clock } = this.d;
    const paymentId = payment.id;
    const now = clock.now();
    if (result === null || result.status === 'pending' || result.status === 'requires_action') {
      // Sin cargo tras 24 h: el intento caduca y libera el cupón.
      if (now.getTime() - payment.createdAt.getTime() >= PAYMENT_EXPIRY_MS) {
        await uow.run((tx) =>
          settleRejectedInTx(tx, paymentId, 'EXPIRED', 'El pago no se completó a tiempo', now),
        );
        return 'expired';
      }
      return 'still_pending';
    }
    if (result.status === 'approved') {
      await uow.run((tx) =>
        settlePaidInTx(
          tx,
          paymentId,
          { userId: payment.userId, courseId: payment.courseId },
          result.chargeId,
          requestId,
          now,
        ),
      );
      this.d.kick?.();
      return 'paid';
    }
    await uow.run((tx) =>
      settleRejectedInTx(
        tx,
        paymentId,
        'REJECTED',
        result.reason ?? 'La pasarela no aprobó el cargo',
        now,
      ),
    );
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
   * solo se actúa sobre esa respuesta. `ignored` si el aviso no es de un pago nuestro.
   */
  async handleWebhook(
    rawBody: Buffer,
    headers: Record<string, string | undefined>,
  ): Promise<'processed' | 'ignored'> {
    const { reader, gateway } = this.d;
    const resolution = await gateway.resolveWebhook(rawBody, headers);
    if (!resolution) return 'ignored';
    const payment = await reader.getPaymentById(resolution.reference);
    if (!payment) return 'ignored';
    if (payment.status !== 'PENDING') return 'processed';
    await this.apply(payment, resolution.result, randomUUID());
    return 'processed';
  }
}
