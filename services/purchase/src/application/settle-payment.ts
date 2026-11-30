import { randomUUID } from 'node:crypto';
import { canTransition } from '../domain/payment.js';
import { enrollmentCreated, paymentConfirmed } from './events.js';
import type { Clock, EnrollmentRecord, PaymentRecord, Tx, UnitOfWork } from './ports/index.js';

/**
 * Cierra un pago pendiente dentro de la transacción del llamador. Idempotente: si el pago ya no
 * está pendiente no hace nada (webhook repetido, reconciliador y petición concurrentes).
 * Devuelve el pago final y la inscripción (si quedó pagado).
 */
export async function settlePaidInTx(
  tx: Tx,
  paymentId: string,
  owner: { userId: string; courseId: string },
  chargeId: string | null,
  requestId: string,
  now: Date,
  newId: () => string = randomUUID,
): Promise<{
  payment: PaymentRecord;
  enrollment: EnrollmentRecord | null;
  changed: boolean;
} | null> {
  // Mismo candado que la reserva de compra: no se puede abrir otro pago mientras este se confirma.
  await tx.lockUserCourse(owner.userId, owner.courseId);
  const payment = await tx.payments.lock(paymentId);
  if (!payment) return null;
  if (!canTransition(payment.status, 'PAID')) {
    const existing =
      payment.status === 'PAID'
        ? await tx.enrollments.find(payment.userId, payment.courseId)
        : null;
    return { payment, enrollment: existing, changed: false };
  }
  await tx.payments.resolve(payment.id, { status: 'PAID', chargeId }, now);
  const paid: PaymentRecord = {
    ...payment,
    status: 'PAID',
    gatewayChargeId: chargeId,
    updatedAt: now,
  };
  let enrollment = await tx.enrollments.find(payment.userId, payment.courseId);
  if (!enrollment) {
    const fresh: EnrollmentRecord = {
      id: newId(),
      userId: payment.userId,
      courseId: payment.courseId,
      courseSlug: payment.courseSlug,
      type: 'PAID',
      paymentId: payment.id,
      expiresAt: null,
      createdAt: now,
    };
    if (await tx.enrollments.insert(fresh)) {
      enrollment = fresh;
      await tx.outbox.add([enrollmentCreated(fresh, requestId, now)]);
    } else {
      enrollment = await tx.enrollments.find(payment.userId, payment.courseId);
    }
  }
  await tx.outbox.add([paymentConfirmed(paid, requestId, now)]);
  return { payment: paid, enrollment, changed: true };
}

export async function settleRejectedInTx(
  tx: Tx,
  paymentId: string,
  status: 'REJECTED' | 'EXPIRED',
  reason: string,
  now: Date,
): Promise<PaymentRecord | null> {
  const payment = await tx.payments.lock(paymentId);
  if (!payment) return null;
  if (!canTransition(payment.status, status)) return payment;
  await tx.payments.resolve(payment.id, { status, reason }, now);
  if (payment.couponId && !payment.couponReleased) {
    await tx.coupons.release(payment.couponId);
    await tx.payments.markCouponReleased(payment.id);
  }
  return { ...payment, status, rejectReason: reason, updatedAt: now };
}

export interface ResolveDeps {
  uow: UnitOfWork;
  clock: Clock;
}

export const PAYMENT_EXPIRY_MS = 24 * 3_600_000;
/** Un 3DS que nadie completó en este plazo hace caducar el pago (el token ya no sirve). */
export const THREE_DS_EXPIRY_MS = 15 * 60_000;
