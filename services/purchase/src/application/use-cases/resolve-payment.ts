import { randomUUID } from 'node:crypto';
import {
  GatewayUnavailableError,
  type AppLogger,
  type Clock,
  type PaymentGateway,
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
    const { reader, gateway, uow, clock } = this.d;
    const payment = await reader.getPaymentById(paymentId);
    if (!payment) return 'unknown';
    if (payment.status !== 'PENDING') return 'already_final';

    let result;
    try {
      result = await gateway.lookup(paymentId);
    } catch (err) {
      if (err instanceof GatewayUnavailableError) return 'still_pending';
      throw err;
    }
    const now = clock.now();
    if (result === null || result.status === 'pending') {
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

  /** Webhook: autentica y vuelve a consultar. `ignored` si el aviso no es de un pago nuestro. */
  async handleWebhook(
    rawBody: Buffer,
    headers: Record<string, string | undefined>,
  ): Promise<'processed' | 'ignored'> {
    const parsed = this.d.gateway.verifyWebhook(rawBody, headers);
    if (!parsed) return 'ignored';
    const outcome = await this.execute(parsed.reference);
    return outcome === 'unknown' ? 'ignored' : 'processed';
  }
}
