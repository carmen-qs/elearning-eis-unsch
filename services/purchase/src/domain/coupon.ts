export interface CouponTerms {
  active: boolean;
  validFrom: Date;
  validUntil: Date;
  maxUses: number;
  usedCount: number;
}

export type CouponProblem =
  'COUPON_INACTIVE' | 'COUPON_NOT_STARTED' | 'COUPON_EXPIRED' | 'COUPON_EXHAUSTED';

/** Los códigos no distinguen mayúsculas ni espacios laterales. */
export function normalizeCouponCode(code: string): string {
  return code.trim().toUpperCase();
}

/** Motivo por el que un cupón no se puede usar ahora, o `null` si es válido. */
export function couponProblem(c: CouponTerms, now: Date): CouponProblem | null {
  if (!c.active) return 'COUPON_INACTIVE';
  if (now < c.validFrom) return 'COUPON_NOT_STARTED';
  if (now >= c.validUntil) return 'COUPON_EXPIRED';
  if (c.usedCount >= c.maxUses) return 'COUPON_EXHAUSTED';
  return null;
}

export const COUPON_MESSAGES: Record<CouponProblem | 'COUPON_NOT_FOUND', string> = {
  COUPON_NOT_FOUND: 'El cupón no existe',
  COUPON_INACTIVE: 'El cupón fue desactivado',
  COUPON_NOT_STARTED: 'El cupón aún no está vigente',
  COUPON_EXPIRED: 'El cupón ya venció',
  COUPON_EXHAUSTED: 'El cupón alcanzó su límite de usos',
};
