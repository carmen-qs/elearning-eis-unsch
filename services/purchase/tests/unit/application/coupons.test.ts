import { describe, expect, it } from 'vitest';
import { DomainError } from '../../../src/domain/errors.js';
import {
  CreateCouponUseCase,
  DeactivateCouponUseCase,
  ListCouponsUseCase,
  QuoteUseCase,
} from '../../../src/application/use-cases/coupons.js';
import {
  GetMyAccessUseCase,
  GetMyPurchaseUseCase,
  ListMyEnrollmentsUseCase,
  ListMyPurchasesUseCase,
} from '../../../src/application/use-cases/queries.js';
import { FakeClock, MemoryCourses, MemoryRateLimiter, MemoryStore } from '../../support/fakes.js';

const DIRECTOR = '22222222-2222-4222-8222-222222222222';
const USER = '11111111-1111-4111-8111-111111111111';

function setup() {
  const store = new MemoryStore();
  const courses = new MemoryCourses();
  const clock = new FakeClock();
  const deps = { uow: store, reader: store, courses, clock };
  courses.add({ slug: 'algoritmos', priceCents: 20_000 });
  return { store, courses, clock, deps };
}
const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return e instanceof DomainError ? e.code : 'other';
  }
};
const in30d = (s: ReturnType<typeof setup>) =>
  new Date(s.clock.current.getTime() + 30 * 86_400_000);

describe('cupones', () => {
  it('crea normalizando el código y deja auditoría', async () => {
    const s = setup();
    const c = await new CreateCouponUseCase(s.deps).execute({
      actorId: DIRECTOR,
      code: 'verano-26',
      discountPct: 15,
      validUntil: in30d(s),
      maxUses: 5,
    });
    expect(c.code).toBe('VERANO-26');
    expect(c.usedCount).toBe(0);
    expect(s.store.audit).toEqual([{ action: 'coupon.created', entityId: c.id }]);
  });

  it('rechaza código duplicado sin distinguir mayúsculas y fechas inválidas', async () => {
    const s = setup();
    const create = new CreateCouponUseCase(s.deps);
    await create.execute({
      actorId: DIRECTOR,
      code: 'abc',
      discountPct: 10,
      validUntil: in30d(s),
      maxUses: 1,
    });
    expect(
      await code(
        create.execute({
          actorId: DIRECTOR,
          code: 'ABC',
          discountPct: 10,
          validUntil: in30d(s),
          maxUses: 1,
        }),
      ),
    ).toBe('COUPON_CODE_TAKEN');
    expect(
      await code(
        create.execute({
          actorId: DIRECTOR,
          code: 'xyz',
          discountPct: 10,
          validUntil: new Date(s.clock.current.getTime() - 1000),
          maxUses: 1,
        }),
      ),
    ).toBe('VALIDATION_ERROR');
    expect(
      await code(
        create.execute({
          actorId: DIRECTOR,
          code: 'xyz',
          discountPct: 10,
          validFrom: in30d(s),
          validUntil: new Date(in30d(s).getTime() - 1),
          maxUses: 1,
        }),
      ),
    ).toBe('VALIDATION_ERROR');
  });

  it('lista y desactiva con auditoría; desactivar uno inexistente es 404', async () => {
    const s = setup();
    const c = await new CreateCouponUseCase(s.deps).execute({
      actorId: DIRECTOR,
      code: 'abc',
      discountPct: 10,
      validUntil: in30d(s),
      maxUses: 1,
    });
    expect((await new ListCouponsUseCase(s.deps).execute(1, 10)).total).toBe(1);
    const off = await new DeactivateCouponUseCase(s.deps).execute({
      actorId: DIRECTOR,
      couponId: c.id,
    });
    expect(off.active).toBe(false);
    expect(s.store.audit.map((a) => a.action)).toContain('coupon.deactivated');
    expect(
      await code(
        new DeactivateCouponUseCase(s.deps).execute({ actorId: DIRECTOR, couponId: 'nope' }),
      ),
    ).toBe('NOT_FOUND');
  });

  it('cotiza con y sin cupón sin consumirlo', async () => {
    const s = setup();
    const c = s.store.addCoupon({ code: 'OFF25', discountPct: 25 });
    const q = new QuoteUseCase(s.deps);
    expect(await q.execute({ userId: USER, courseSlug: 'algoritmos' })).toMatchObject({
      discountPct: 0,
      amountCents: 20_000,
    });
    expect(
      await q.execute({ userId: USER, courseSlug: 'algoritmos', couponCode: 'off25' }),
    ).toMatchObject({
      discountPct: 25,
      amountCents: 15_000,
      originalAmountCents: 20_000,
    });
    expect(s.store.coupons.get(c.id)!.usedCount).toBe(0);
  });

  it('la cotización tiene límite de tasa por usuario (impide adivinar cupones)', async () => {
    const s = setup();
    const limiter = new MemoryRateLimiter(2);
    const q = new QuoteUseCase({ ...s.deps, rateLimiter: limiter });
    await q.execute({ userId: USER, courseSlug: 'algoritmos' });
    await q.execute({ userId: USER, courseSlug: 'algoritmos' });
    expect(
      await code(q.execute({ userId: USER, courseSlug: 'algoritmos', couponCode: 'ADIVINA1' })),
    ).toBe('RATE_LIMITED');
  });

  it('la cotización informa cupones inválidos y cursos no cotizables', async () => {
    const s = setup();
    s.store.addCoupon({ code: 'VIEJO', validUntil: new Date('2026-11-02T00:00:00Z') });
    s.courses.add({ slug: 'gratis', modality: 'free_limited', priceCents: null });
    const q = new QuoteUseCase(s.deps);
    expect(
      await code(q.execute({ userId: USER, courseSlug: 'algoritmos', couponCode: 'NOPE' })),
    ).toBe('COUPON_NOT_FOUND');
    expect(
      await code(q.execute({ userId: USER, courseSlug: 'algoritmos', couponCode: 'VIEJO' })),
    ).toBe('COUPON_EXPIRED');
    expect(await code(q.execute({ userId: USER, courseSlug: 'gratis' }))).toBe('COURSE_NOT_PAID');
    expect(await code(q.execute({ userId: USER, courseSlug: 'nada' }))).toBe('NOT_FOUND');
    s.courses.down = true;
    expect(await code(q.execute({ userId: USER, courseSlug: 'algoritmos' }))).toBe(
      'SERVICE_UNAVAILABLE',
    );
  });
});

describe('consultas', () => {
  it('historial paginado, detalle propio y acceso', async () => {
    const s = setup();
    const now = s.clock.now();
    for (let i = 0; i < 3; i++) {
      s.store.payments.set(`p${i}`, {
        id: `p${i}`,
        userId: USER,
        courseId: `c${i}`,
        courseSlug: `s${i}`,
        currency: 'PEN',
        tokenHash: null,
        threeDsRequired: false,
        originalAmountCents: 100,
        amountCents: 100,
        couponId: null,
        couponCode: null,
        gateway: 'fake',
        gatewayChargeId: null,
        status: 'PAID',
        rejectReason: null,
        idempotencyKey: `k${i}`,
        requestFingerprint: 'f',
        couponReleased: false,
        createdAt: new Date(now.getTime() + i),
        updatedAt: now,
      });
    }
    s.store.enrollments.set('e', {
      id: 'e',
      userId: USER,
      courseId: 'c0',
      courseSlug: 's0',
      type: 'FREE',
      paymentId: null,
      expiresAt: new Date(now.getTime() + 1000),
      createdAt: now,
    });
    const list = await new ListMyPurchasesUseCase(s.deps).execute(USER, 1, 2);
    expect(list.items.map((i) => i.id)).toEqual(['p2', 'p1']);
    expect(list.total).toBe(3);
    expect((await new ListMyPurchasesUseCase(s.deps).execute('otro', 1, 2)).items).toEqual([]);
    expect((await new GetMyPurchaseUseCase(s.deps).execute(USER, 'p0')).id).toBe('p0');
    expect(await code(new GetMyPurchaseUseCase(s.deps).execute('otro', 'p0'))).toBe('NOT_FOUND');
    expect((await new ListMyEnrollmentsUseCase(s.deps).execute(USER)).items[0]?.hasAccess).toBe(
      true,
    );
    const access = new GetMyAccessUseCase(s.deps);
    expect(await access.execute(USER, 'c0')).toMatchObject({ hasAccess: true, type: 'FREE' });
    expect(await access.execute(USER, 'zzz')).toEqual({
      hasAccess: false,
      type: null,
      expiresAt: null,
    });
    s.clock.advance(5000);
    expect((await access.execute(USER, 'c0')).hasAccess).toBe(false);
  });
});
