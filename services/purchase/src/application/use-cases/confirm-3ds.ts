import { randomUUID } from 'node:crypto';
import { splitFullName } from '../../domain/payer-name.js';
import { DomainError } from '../../domain/errors.js';
import {
  GatewayUnavailableError,
  type AppLogger,
  type Clock,
  type EnrollmentRecord,
  type PaymentGateway,
  type PaymentRecord,
  type PurchaseReader,
  type StoredResponse,
  type UnitOfWork,
} from '../ports/index.js';
import { settlePaidInTx, settleRejectedInTx } from '../settle-payment.js';
import { toEnrollmentView, toPurchaseView } from '../views.js';
import { tokenHashOf } from './purchase-course.js';

export interface ConfirmThreeDsDeps {
  uow: UnitOfWork;
  reader: PurchaseReader;
  gateway: PaymentGateway;
  clock: Clock;
  logger: AppLogger;
  kick?: () => void;
}

export interface ConfirmThreeDsInput {
  userId: string;
  paymentId: string;
  /** El MISMO token con el que se inició el pago (Culqi lo reutiliza para el reenvío con 3DS). */
  paymentToken: string;
  email: string;
  /** Lo que devolvió Culqi3DS en el navegador; se reenvía sin tocar. */
  parameters3DS: Record<string, unknown>;
  deviceId?: string | undefined;
  payerName?: string | undefined;
  requestId: string;
}

const notPending = () =>
  new DomainError(
    'PURCHASE_NOT_PENDING',
    'Este pago ya no espera la verificación de tu banco. Revisa el estado de tu compra.',
  );

/**
 * Cierra un pago que esperaba 3DS: reenvía a Culqi el mismo token con `authentication_3DS` (flujo de las
 * demos oficiales de Culqi) UNA sola vez. El reclamo atómico del pago evita que un doble clic o dos
 * pestañas envíen el cobro dos veces; si el resultado queda desconocido el pago sigue pendiente y se
 * concilia consultando, nunca cobrando de nuevo.
 */
export class ConfirmThreeDsUseCase {
  constructor(private readonly d: ConfirmThreeDsDeps) {}

  async execute(i: ConfirmThreeDsInput): Promise<StoredResponse> {
    const { reader, uow, gateway, clock } = this.d;
    const payment = await reader.getPayment(i.userId, i.paymentId);
    if (!payment) throw new DomainError('NOT_FOUND', 'No encontramos esa compra');
    if (payment.status !== 'PENDING' || !payment.threeDsRequired) throw notPending();
    if (!payment.tokenHash || payment.tokenHash !== tokenHashOf(i.paymentToken)) {
      throw new DomainError(
        'PAYMENT_TOKEN_MISMATCH',
        'El medio de pago no corresponde a esta compra. Vuelve a empezar el pago.',
      );
    }
    // Reclamo atómico: solo una solicitud puede reenviar el cobro.
    const claimed = await uow.run((tx) => tx.payments.claimThreeDs(payment.id));
    if (!claimed) throw notPending();

    let result;
    try {
      result = await gateway.charge({
        reference: payment.id,
        amountCents: payment.amountCents,
        currency: 'PEN',
        token: i.paymentToken,
        email: i.email,
        description: `Curso ${payment.courseSlug}`.slice(0, 80),
        authentication3DS: i.parameters3DS,
        deviceId: i.deviceId,
        payer: splitFullName(i.payerName) ?? undefined,
      });
    } catch (err) {
      if (err instanceof GatewayUnavailableError) {
        this.d.logger.warn(
          { paymentId: payment.id },
          '3DS: la pasarela no respondió; el pago queda pendiente y se concilia',
        );
        return this.pending(payment);
      }
      throw err;
    }

    const now = clock.now();
    if (result.status === 'approved') {
      const settled = await uow.run((tx) =>
        settlePaidInTx(
          tx,
          payment.id,
          { userId: payment.userId, courseId: payment.courseId },
          result.chargeId,
          i.requestId,
          now,
          randomUUID,
        ),
      );
      this.d.kick?.();
      return this.paid(settled!.payment, settled!.enrollment, now);
    }
    if (result.status === 'pending') return this.pending(payment);
    const reason =
      result.status === 'requires_action'
        ? 'Tu banco no completó la verificación del pago. Intenta de nuevo.'
        : (result.reason ?? 'La pasarela no aprobó el cargo');
    const rejected = await uow.run((tx) =>
      settleRejectedInTx(tx, payment.id, 'REJECTED', reason, now),
    );
    const p = rejected ?? { ...payment, status: 'REJECTED' as const, rejectReason: reason };
    return {
      status: 402,
      body: {
        error: {
          code: 'PAYMENT_REJECTED',
          message: `Tu pago fue rechazado: ${reason}`,
          details: { purchase: toPurchaseView(p) },
        },
      },
    };
  }

  private paid(
    payment: PaymentRecord,
    enrollment: EnrollmentRecord | null,
    now: Date,
  ): StoredResponse {
    return {
      status: 200,
      body: {
        purchase: toPurchaseView(payment),
        enrollment: enrollment ? toEnrollmentView(enrollment, now) : null,
      },
    };
  }

  private pending(payment: PaymentRecord): StoredResponse {
    return {
      status: 202,
      body: { purchase: toPurchaseView({ ...payment, status: 'PENDING' }), enrollment: null },
    };
  }
}
