import type { DomainEvent, EnrollmentRecord, PaymentRecord } from './ports/index.js';

export const enrollmentCreated = (
  e: EnrollmentRecord,
  requestId: string,
  now: Date,
): DomainEvent => ({
  type: 'enrollment.created',
  occurredAt: now.toISOString(),
  requestId,
  payload: {
    enrollmentId: e.id,
    userId: e.userId,
    courseId: e.courseId,
    courseSlug: e.courseSlug,
    type: e.type,
    expiresAt: e.expiresAt ? e.expiresAt.toISOString() : null,
    enrolledAt: e.createdAt.toISOString(),
  },
});

export const enrollmentExpired = (
  e: EnrollmentRecord,
  requestId: string,
  now: Date,
): DomainEvent => ({
  type: 'enrollment.expired',
  occurredAt: now.toISOString(),
  requestId,
  payload: {
    enrollmentId: e.id,
    userId: e.userId,
    courseId: e.courseId,
    courseSlug: e.courseSlug,
    expiredAt: now.toISOString(),
  },
});

export const paymentConfirmed = (p: PaymentRecord, requestId: string, now: Date): DomainEvent => ({
  type: 'payment.confirmed',
  occurredAt: now.toISOString(),
  requestId,
  payload: {
    paymentId: p.id,
    userId: p.userId,
    courseId: p.courseId,
    courseSlug: p.courseSlug,
    amountCents: p.amountCents,
    currency: p.currency,
    couponCode: p.couponCode,
    paidAt: now.toISOString(),
  },
});
