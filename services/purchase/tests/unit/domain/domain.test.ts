import { describe, expect, it } from 'vitest';
import { applyDiscount } from '../../../src/domain/pricing.js';
import { couponProblem, normalizeCouponCode } from '../../../src/domain/coupon.js';
import { windowState } from '../../../src/domain/access-window.js';
import { hasAccess } from '../../../src/domain/enrollment.js';
import { canTransition, isTerminal } from '../../../src/domain/payment.js';

const now = new Date('2026-12-01T12:00:00Z');
const at = (h: number) => new Date(now.getTime() + h * 3_600_000);

describe('pricing', () => {
  it('aplica el porcentaje y redondea al céntimo', () => {
    expect(applyDiscount(10_000, 25)).toEqual({ amountCents: 7_500, discountCents: 2_500 });
    expect(applyDiscount(9_999, 33)).toEqual({ amountCents: 6_699, discountCents: 3_300 });
  });
  it('0 % no cambia el precio y 100 % lo deja en cero', () => {
    expect(applyDiscount(5_000, 0).amountCents).toBe(5_000);
    expect(applyDiscount(5_000, 100).amountCents).toBe(0);
  });
  it('rechaza porcentajes y precios inválidos', () => {
    expect(() => applyDiscount(100, 101)).toThrow();
    expect(() => applyDiscount(-1, 10)).toThrow();
    expect(() => applyDiscount(1.5, 10)).toThrow();
  });
});

describe('coupon', () => {
  const base = { active: true, validFrom: at(-1), validUntil: at(1), maxUses: 2, usedCount: 0 };
  it('normaliza el código', () => {
    expect(normalizeCouponCode('  verano-26 ')).toBe('VERANO-26');
  });
  it('un cupón vigente no tiene problema', () => {
    expect(couponProblem(base, now)).toBeNull();
  });
  it('detecta cada motivo de rechazo', () => {
    expect(couponProblem({ ...base, active: false }, now)).toBe('COUPON_INACTIVE');
    expect(couponProblem({ ...base, validFrom: at(1) }, now)).toBe('COUPON_NOT_STARTED');
    expect(couponProblem({ ...base, validUntil: at(-0.5) }, now)).toBe('COUPON_EXPIRED');
    expect(couponProblem({ ...base, usedCount: 2 }, now)).toBe('COUPON_EXHAUSTED');
  });
  it('el instante exacto de fin ya no es vigente', () => {
    expect(couponProblem({ ...base, validUntil: now }, now)).toBe('COUPON_EXPIRED');
  });
});

describe('access window', () => {
  const w = { start: at(-2), end: at(2) };
  it('upcoming, open y closed', () => {
    expect(windowState(w, at(-3))).toBe('upcoming');
    expect(windowState(w, now)).toBe('open');
    expect(windowState(w, at(2))).toBe('closed');
    expect(windowState(w, at(3))).toBe('closed');
  });
});

describe('enrollment access', () => {
  it('PAID no vence', () => {
    expect(hasAccess({ type: 'PAID', expiresAt: null }, at(100_000))).toBe(true);
  });
  it('FREE vence en expiresAt', () => {
    expect(hasAccess({ type: 'FREE', expiresAt: at(1) }, now)).toBe(true);
    expect(hasAccess({ type: 'FREE', expiresAt: now }, now)).toBe(false);
    expect(hasAccess({ type: 'FREE', expiresAt: null }, now)).toBe(false);
  });
});

describe('payment state machine', () => {
  it('solo PENDING transita', () => {
    expect(canTransition('PENDING', 'PAID')).toBe(true);
    expect(canTransition('PENDING', 'REJECTED')).toBe(true);
    expect(canTransition('PENDING', 'EXPIRED')).toBe(true);
    expect(canTransition('PAID', 'REJECTED')).toBe(false);
    expect(canTransition('REJECTED', 'PAID')).toBe(false);
    expect(canTransition('PENDING', 'PENDING')).toBe(false);
  });
  it('los estados finales son terminales', () => {
    expect(isTerminal('PENDING')).toBe(false);
    expect(isTerminal('PAID')).toBe(true);
  });
});
