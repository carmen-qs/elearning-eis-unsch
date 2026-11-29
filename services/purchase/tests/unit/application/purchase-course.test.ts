import { beforeEach, describe, expect, it } from 'vitest';
import { DomainError } from '../../../src/domain/errors.js';
import {
  PurchaseCourseUseCase,
  type PurchaseInput,
} from '../../../src/application/use-cases/purchase-course.js';
import { ResolvePaymentUseCase } from '../../../src/application/use-cases/resolve-payment.js';
import { FakePaymentGateway } from '../../../src/infrastructure/gateway/fake-gateway.js';
import {
  FakeClock,
  MemoryCourses,
  MemoryIdempotency,
  MemoryRateLimiter,
  MemoryStore,
  silentLogger,
} from '../../support/fakes.js';

const USER = '11111111-1111-4111-8111-111111111111';

function setup() {
  const store = new MemoryStore();
  const courses = new MemoryCourses();
  const gateway = new FakePaymentGateway();
  const idempotency = new MemoryIdempotency();
  const rateLimiter = new MemoryRateLimiter();
  const clock = new FakeClock();
  const useCase = new PurchaseCourseUseCase({
    uow: store,
    courses,
    gateway,
    idempotency,
    rateLimiter,
    clock,
    logger: silentLogger,
  });
  const resolver = new ResolvePaymentUseCase({
    uow: store,
    reader: store,
    gateway,
    clock,
    logger: silentLogger,
  });
  const course = courses.add({ slug: 'algoritmos', priceCents: 10_000 });
  const input = (over: Partial<PurchaseInput> = {}): PurchaseInput => ({
    userId: USER,
    courseSlug: 'algoritmos',
    paymentToken: 'tok_ok',
    email: 'ana@example.com',
    idempotencyKey: 'key-0001-abcd',
    requestId: 'req-1',
    ...over,
  });
  return {
    store,
    courses,
    gateway,
    idempotency,
    rateLimiter,
    clock,
    useCase,
    resolver,
    course,
    input,
  };
}

const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return e instanceof DomainError ? e.code : 'other:' + String(e);
  }
};

describe('PurchaseCourseUseCase', () => {
  let s: ReturnType<typeof setup>;
  beforeEach(() => {
    s = setup();
  });

  it('compra feliz: un cargo, pago PAID, inscripción y eventos', async () => {
    const out = await s.useCase.execute(s.input());
    expect(out.status).toBe(201);
    expect(out.replayed).toBe(false);
    expect(s.gateway.chargeCalls).toBe(1);
    expect([...s.store.payments.values()].map((p) => p.status)).toEqual(['PAID']);
    expect(s.store.enrollments.size).toBe(1);
    expect(s.store.events.map((e) => e.type).sort()).toEqual([
      'enrollment.created',
      'payment.confirmed',
    ]);
  });

  it('repetir la misma solicitud devuelve el resultado original sin cobrar', async () => {
    const first = await s.useCase.execute(s.input());
    const again = await s.useCase.execute(s.input());
    expect(again.replayed).toBe(true);
    expect(again.body).toEqual(first.body);
    expect(s.gateway.chargeCalls).toBe(1);
  });

  it('misma clave con otra solicitud: IDEMPOTENCY_KEY_REUSED', async () => {
    await s.useCase.execute(s.input());
    expect(await code(s.useCase.execute(s.input({ paymentToken: 'tok_otro' })))).toBe(
      'IDEMPOTENCY_KEY_REUSED',
    );
  });

  it('solicitud en curso: REQUEST_IN_PROGRESS', async () => {
    s.idempotency.map.set(`${USER}:key-0001-abcd`, {
      state: 'processing',
      fingerprint: (
        await import('../../../src/application/use-cases/purchase-course.js')
      ).fingerprintOf(s.input()),
    });
    expect(await code(s.useCase.execute(s.input()))).toBe('REQUEST_IN_PROGRESS');
  });

  it('pago rechazado: 402, sin inscripción, y se puede reintentar con otra clave', async () => {
    const out = await s.useCase.execute(s.input({ paymentToken: 'tok_declined' }));
    expect(out.status).toBe(402);
    expect((out.body as { error: { code: string } }).error.code).toBe('PAYMENT_REJECTED');
    expect(s.store.enrollments.size).toBe(0);
    const retry = await s.useCase.execute(s.input({ idempotencyKey: 'key-0002-abcd' }));
    expect(retry.status).toBe(201);
  });

  it('la repetición de un rechazo reproduce el 402 sin volver a cobrar', async () => {
    await s.useCase.execute(s.input({ paymentToken: 'tok_declined' }));
    const again = await s.useCase.execute(s.input({ paymentToken: 'tok_declined' }));
    expect(again.status).toBe(402);
    expect(again.replayed).toBe(true);
    expect(s.gateway.chargeCalls).toBe(1);
  });

  it('timeout de la pasarela: queda PENDING (202) y el reconciliador lo confirma sin cobrar otra vez', async () => {
    const out = await s.useCase.execute(s.input({ paymentToken: 'tok_timeout' }));
    expect(out.status).toBe(202);
    expect(s.store.enrollments.size).toBe(0);
    const [payment] = [...s.store.payments.values()];
    expect(payment?.status).toBe('PENDING');
    expect(await s.resolver.execute(payment!.id)).toBe('paid');
    expect([...s.store.payments.values()][0]?.status).toBe('PAID');
    expect(s.store.enrollments.size).toBe(1);
    expect(s.gateway.chargeCalls).toBe(1);
    // resolver de nuevo es idempotente
    expect(await s.resolver.execute(payment!.id)).toBe('already_final');
    expect(s.store.events.filter((e) => e.type === 'enrollment.created')).toHaveLength(1);
  });

  it('pasarela caída sin cargo: pendiente, y tras 24 h caduca liberando el cupón', async () => {
    s.store.addCoupon({ code: 'VERANO' });
    const out = await s.useCase.execute(
      s.input({ paymentToken: 'tok_unavailable', couponCode: 'verano' }),
    );
    expect(out.status).toBe(202);
    const coupon = [...s.store.coupons.values()][0]!;
    expect(coupon.usedCount).toBe(1);
    const [payment] = [...s.store.payments.values()];
    expect(await s.resolver.execute(payment!.id)).toBe('still_pending');
    s.clock.advance(25 * 3_600_000);
    expect(await s.resolver.execute(payment!.id)).toBe('expired');
    expect(coupon.usedCount).toBe(0);
  });

  it('no permite un segundo pago pendiente del mismo curso con otra clave', async () => {
    await s.useCase.execute(s.input({ paymentToken: 'tok_unavailable' }));
    expect(await code(s.useCase.execute(s.input({ idempotencyKey: 'key-0002-abcd' })))).toBe(
      'PURCHASE_PENDING',
    );
  });

  it('ya inscrito: ALREADY_ENROLLED y no cobra', async () => {
    await s.useCase.execute(s.input());
    expect(await code(s.useCase.execute(s.input({ idempotencyKey: 'key-0003-abcd' })))).toBe(
      'ALREADY_ENROLLED',
    );
    expect(s.gateway.chargeCalls).toBe(1);
  });

  it('curso inexistente, gratuito o catálogo caído', async () => {
    expect(await code(s.useCase.execute(s.input({ courseSlug: 'no-existe' })))).toBe('NOT_FOUND');
    s.courses.add({ slug: 'gratis', modality: 'free_limited', priceCents: null });
    expect(
      await code(
        s.useCase.execute(s.input({ courseSlug: 'gratis', idempotencyKey: 'key-0004-abcd' })),
      ),
    ).toBe('COURSE_NOT_PAID');
    s.courses.down = true;
    expect(await code(s.useCase.execute(s.input({ idempotencyKey: 'key-0005-abcd' })))).toBe(
      'SERVICE_UNAVAILABLE',
    );
    expect(s.gateway.chargeCalls).toBe(0);
  });

  it('un error previo al cobro libera la clave para corregir y reintentar', async () => {
    expect(await code(s.useCase.execute(s.input({ couponCode: 'NOPE' })))).toBe('COUPON_NOT_FOUND');
    const ok = await s.useCase.execute(s.input());
    expect(ok.status).toBe(201);
  });

  it('Redis caído: falla cerrada con 503 y sin cobrar', async () => {
    s.idempotency.down = true;
    expect(await code(s.useCase.execute(s.input()))).toBe('SERVICE_UNAVAILABLE');
    expect(s.gateway.chargeCalls).toBe(0);
  });

  it('límite de tasa: RATE_LIMITED', async () => {
    s.rateLimiter.limit = 0;
    expect(await code(s.useCase.execute(s.input()))).toBe('RATE_LIMITED');
  });

  it('cupón: cobra el precio con descuento y consume un uso', async () => {
    s.store.addCoupon({ code: 'VERANO', discountPct: 25 });
    const out = await s.useCase.execute(s.input({ couponCode: ' verano ' }));
    expect(out.status).toBe(201);
    const p = [...s.store.payments.values()][0]!;
    expect(p.amountCents).toBe(7_500);
    expect(p.originalAmountCents).toBe(10_000);
    expect([...s.store.coupons.values()][0]!.usedCount).toBe(1);
  });

  it('cupón rechazado por la pasarela libera el uso', async () => {
    s.store.addCoupon({ code: 'VERANO' });
    await s.useCase.execute(s.input({ couponCode: 'VERANO', paymentToken: 'tok_declined' }));
    expect([...s.store.coupons.values()][0]!.usedCount).toBe(0);
  });

  it('cupón agotado, vencido o desactivado se rechaza sin cobrar', async () => {
    s.store.addCoupon({ code: 'UNO', maxUses: 1, usedCount: 1 });
    s.store.addCoupon({ code: 'VIEJO', validUntil: new Date('2026-11-15T00:00:00Z') });
    s.store.addCoupon({ code: 'APAGADO', active: false });
    expect(
      await code(
        s.useCase.execute(s.input({ couponCode: 'UNO', idempotencyKey: 'key-1000-abcd' })),
      ),
    ).toBe('COUPON_EXHAUSTED');
    expect(
      await code(
        s.useCase.execute(s.input({ couponCode: 'VIEJO', idempotencyKey: 'key-1001-abcd' })),
      ),
    ).toBe('COUPON_EXPIRED');
    expect(
      await code(
        s.useCase.execute(s.input({ couponCode: 'APAGADO', idempotencyKey: 'key-1002-abcd' })),
      ),
    ).toBe('COUPON_INACTIVE');
    expect(s.gateway.chargeCalls).toBe(0);
  });

  it('cupón del 100 %: inscribe sin llamar a la pasarela', async () => {
    s.store.addCoupon({ code: 'GRATIS', discountPct: 100 });
    const out = await s.useCase.execute(s.input({ couponCode: 'GRATIS' }));
    expect(out.status).toBe(201);
    expect(s.gateway.chargeCalls).toBe(0);
    const p = [...s.store.payments.values()][0]!;
    expect(p.gateway).toBe('none');
    expect(p.amountCents).toBe(0);
    expect(s.store.enrollments.size).toBe(1);
  });

  it('webhook con firma inválida se rechaza', async () => {
    await expect(
      s.resolver.handleWebhook(Buffer.from('{}'), { 'x-signature': 'mala' }),
    ).rejects.toThrow();
  });
});
