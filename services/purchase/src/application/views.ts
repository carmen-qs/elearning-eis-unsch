import { hasAccess } from '../domain/enrollment.js';
import type { CouponRecord, EnrollmentRecord, PaymentRecord } from './ports/index.js';

export const toPurchaseView = (p: PaymentRecord) => ({
  id: p.id,
  courseId: p.courseId,
  courseSlug: p.courseSlug,
  currency: p.currency,
  originalAmountCents: p.originalAmountCents,
  amountCents: p.amountCents,
  couponCode: p.couponCode,
  status: p.status,
  rejectReason: p.rejectReason,
  createdAt: p.createdAt.toISOString(),
});

export const toEnrollmentView = (e: EnrollmentRecord, now: Date) => ({
  id: e.id,
  courseId: e.courseId,
  courseSlug: e.courseSlug,
  type: e.type,
  expiresAt: e.expiresAt ? e.expiresAt.toISOString() : null,
  hasAccess: hasAccess(e, now),
  createdAt: e.createdAt.toISOString(),
});

export const toCouponView = (c: CouponRecord) => ({
  id: c.id,
  code: c.code,
  discountPct: c.discountPct,
  validFrom: c.validFrom.toISOString(),
  validUntil: c.validUntil.toISOString(),
  maxUses: c.maxUses,
  usedCount: c.usedCount,
  active: c.active,
  createdAt: c.createdAt.toISOString(),
});
