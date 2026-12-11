import { randomUUID } from 'node:crypto';
import { COUPON_MESSAGES, couponProblem, normalizeCouponCode } from '../../domain/coupon.js';
import { DomainError } from '../../domain/errors.js';
import { applyDiscount } from '../../domain/pricing.js';
import {
  CourseDirectoryUnavailableError,
  type Clock,
  type CourseDirectory,
  type PurchaseReader,
  type RateLimiter,
  type UnitOfWork,
} from '../ports/index.js';
import { toCouponView } from '../views.js';
import { unavailable } from './purchase-course.js';

export interface CouponDeps {
  uow: UnitOfWork;
  reader: PurchaseReader;
  courses: CourseDirectory;
  clock: Clock;
  newId?: () => string;
  /** Limita las cotizaciones por usuario: sin él se podrían adivinar códigos de cupón. */
  rateLimiter?: RateLimiter;
}

export class CreateCouponUseCase {
  constructor(private readonly d: CouponDeps) {}

  async execute(input: {
    actorId: string;
    code: string;
    discountPct: number;
    validFrom?: Date | undefined;
    validUntil: Date;
    maxUses: number;
  }) {
    const now = this.d.clock.now();
    const validFrom = input.validFrom ?? now;
    if (input.validUntil <= validFrom) {
      throw new DomainError(
        'VALIDATION_ERROR',
        'La fecha de fin debe ser posterior a la de inicio',
      );
    }
    if (input.validUntil <= now) {
      throw new DomainError('VALIDATION_ERROR', 'La fecha de fin debe estar en el futuro');
    }
    const code = normalizeCouponCode(input.code);
    const coupon = {
      id: (this.d.newId ?? randomUUID)(),
      code,
      discountPct: input.discountPct,
      validFrom,
      validUntil: input.validUntil,
      maxUses: input.maxUses,
      usedCount: 0,
      active: true,
      createdAt: now,
      createdBy: input.actorId,
    };
    await this.d.uow.run(async (tx) => {
      if ((await tx.coupons.insert(coupon)) === 'duplicate') {
        throw new DomainError('COUPON_CODE_TAKEN', 'Ya existe un cupón con ese código');
      }
      await tx.audit.record({
        actorId: input.actorId,
        action: 'coupon.created',
        entity: 'coupon',
        entityId: coupon.id,
        data: { code, discountPct: input.discountPct, maxUses: input.maxUses },
      });
    });
    return toCouponView(coupon);
  }
}

export class ListCouponsUseCase {
  constructor(private readonly d: Pick<CouponDeps, 'reader'>) {}
  async execute(page: number, pageSize: number) {
    const r = await this.d.reader.listCoupons(page, pageSize);
    return { ...r, items: r.items.map(toCouponView) };
  }
}

export class DeactivateCouponUseCase {
  constructor(private readonly d: Pick<CouponDeps, 'uow' | 'clock'>) {}
  async execute(input: { actorId: string; couponId: string }) {
    const now = this.d.clock.now();
    return this.d.uow.run(async (tx) => {
      const c = await tx.coupons.deactivate(input.couponId, input.actorId, now);
      if (!c) throw new DomainError('NOT_FOUND', 'El cupón no existe');
      await tx.audit.record({
        actorId: input.actorId,
        action: 'coupon.deactivated',
        entity: 'coupon',
        entityId: c.id,
        data: { code: c.code },
      });
      return toCouponView(c);
    });
  }
}

/** Cotiza el precio final sin consumir el cupón (FR-012). */
export class QuoteUseCase {
  constructor(private readonly d: CouponDeps) {}

  async execute(input: { userId: string; courseSlug: string; couponCode?: string | undefined }) {
    if (this.d.rateLimiter) {
      let limit;
      try {
        limit = await this.d.rateLimiter.hit(input.userId, 'quote');
      } catch {
        throw unavailable();
      }
      if (!limit.allowed) {
        throw new DomainError(
          'RATE_LIMITED',
          'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.',
          {
            retryAfterSeconds: limit.retryAfterSeconds,
          },
        );
      }
    }
    let course;
    try {
      course = await this.d.courses.getBySlug(input.courseSlug);
    } catch (err) {
      if (err instanceof CourseDirectoryUnavailableError) throw unavailable();
      throw err;
    }
    if (!course) throw new DomainError('NOT_FOUND', 'El curso no está disponible');
    if (!course.available) {
      throw new DomainError('COURSE_NOT_AVAILABLE', 'Este curso aún no está disponible');
    }
    if (course.modality !== 'paid' || !course.priceCents) {
      throw new DomainError(
        'COURSE_NOT_PAID',
        'Este curso es gratuito: usa la inscripción gratuita',
      );
    }
    let discountPct = 0;
    if (input.couponCode) {
      const coupon = await this.d.reader.findCouponByCode(normalizeCouponCode(input.couponCode));
      if (!coupon) throw new DomainError('COUPON_NOT_FOUND', COUPON_MESSAGES.COUPON_NOT_FOUND);
      const problem = couponProblem(coupon, this.d.clock.now());
      if (problem) throw new DomainError(problem, COUPON_MESSAGES[problem]);
      discountPct = coupon.discountPct;
    }
    return {
      courseSlug: course.slug,
      currency: 'PEN' as const,
      originalAmountCents: course.priceCents,
      discountPct,
      amountCents: applyDiscount(course.priceCents, discountPct).amountCents,
    };
  }
}
