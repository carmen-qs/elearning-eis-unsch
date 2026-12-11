import { beforeEach, describe, expect, it } from 'vitest';
import { DomainError } from '../../../src/domain/errors.js';
import {
  PurchaseCourseUseCase,
  type PurchaseInput,
} from '../../../src/application/use-cases/purchase-course.js';
import { ConfirmThreeDsUseCase } from '../../../src/application/use-cases/confirm-3ds.js';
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

  it('spec 017 (FR-026): un curso «Próximamente» no se compra ni se cobra', async () => {
    s.courses.add({ slug: 'pronto', priceCents: 10_000, available: false });
    expect(await code(s.useCase.execute(s.input({ courseSlug: 'pronto' })))).toBe(
      'COURSE_NOT_AVAILABLE',
    );
    expect(s.gateway.chargeCalls).toBe(0);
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

describe('token de un solo uso (Culqi) y conciliación', () => {
  it('con tokens de un solo uso, repetir el token con otra clave da PAYMENT_TOKEN_REUSED sin cobrar', async () => {
    const s = setup();
    s.gateway.singleUseTokens = true;
    const first = await s.useCase.execute(s.input({ paymentToken: 'tok_declined' }));
    expect(first.status).toBe(402);
    expect(
      await code(
        s.useCase.execute(
          s.input({ paymentToken: 'tok_declined', idempotencyKey: 'key-0002-abcd' }),
        ),
      ),
    ).toBe('PAYMENT_TOKEN_REUSED');
    expect(s.gateway.chargeCalls).toBe(1);
    expect(s.store.payments.size).toBe(1);
  });

  it('guarda solo el hash del token, nunca el token', async () => {
    const s = setup();
    s.gateway.singleUseTokens = true;
    await s.useCase.execute(s.input({ paymentToken: 'tok_ok' }));
    const p = [...s.store.payments.values()][0]!;
    expect(p.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(p)).not.toContain('tok_ok');
  });

  it('sin tokens de un solo uso (pasarela falsa) el mismo token se puede repetir', async () => {
    const s = setup();
    await s.useCase.execute(s.input({ paymentToken: 'tok_declined' }));
    const again = await s.useCase.execute(
      s.input({ paymentToken: 'tok_declined', idempotencyKey: 'key-0002-abcd' }),
    );
    expect(again.status).toBe(402);
    expect(s.gateway.chargeCalls).toBe(2);
    expect([...s.store.payments.values()].every((p) => p.tokenHash === null)).toBe(true);
  });

  it('SC-006: un cobro de resultado desconocido se concilia en menos de 2 minutos (≤ 60 s de espera + 30 s de intervalo)', async () => {
    const s = setup();
    const out = await s.useCase.execute(s.input({ paymentToken: 'tok_timeout' }));
    expect(out.status).toBe(202);
    // Antes del mínimo de edad (60 s) el lote no lo toma.
    s.clock.advance(59_000);
    expect((await s.resolver.reconcileBatch(60_000)).checked).toBe(0);
    // Pasados 60 s y con el siguiente turno del reconciliador (cada 30 s) queda resuelto: 90 s < 2 min.
    s.clock.advance(31_000);
    const r = await s.resolver.reconcileBatch(60_000);
    expect(r).toEqual({ checked: 1, resolved: 1 });
    expect([...s.store.payments.values()][0]!.status).toBe('PAID');
    expect(s.gateway.chargeCalls).toBe(1); // jamás se vuelve a cobrar
  });
});

describe('3DS (US5): el banco pide autenticación y el mismo token se reenvía con authentication_3DS', () => {
  const params = { eci: '05', xid: 'x', cavv: 'c', protocolVersion: '2.2.0' };
  const OTHER = '22222222-2222-4222-8222-222222222222';

  async function pending3ds() {
    const s = setup();
    s.gateway.singleUseTokens = true;
    const out = await s.useCase.execute(s.input({ paymentToken: 'tok_3ds' }));
    const payment = [...s.store.payments.values()][0]!;
    const confirm = new ConfirmThreeDsUseCase({
      uow: s.store,
      reader: s.store,
      gateway: s.gateway,
      clock: s.clock,
      logger: silentLogger,
    });
    const body = (over: Record<string, unknown> = {}) => ({
      userId: USER,
      paymentId: payment.id,
      paymentToken: 'tok_3ds',
      email: 'ana@example.com',
      parameters3DS: params,
      requestId: 'req-3ds',
      ...over,
    });
    return { s, out, payment, confirm, body };
  }

  it('el primer cobro con REVIEW deja el pago PENDING con 3DS y devuelve la acción al navegador', async () => {
    const { s, out, payment } = await pending3ds();
    expect(out.status).toBe(202);
    expect(out.body).toMatchObject({
      purchase: { status: 'PENDING' },
      enrollment: null,
      action: { type: 'three_ds' },
    });
    expect(payment.threeDsRequired).toBe(true);
    expect(s.store.enrollments.size).toBe(0);
    expect(s.gateway.chargeCalls).toBe(1);
  });

  it('repetir la solicitud original reproduce el 202 con la acción, sin cobrar', async () => {
    const { s } = await pending3ds();
    const again = await s.useCase.execute(s.input({ paymentToken: 'tok_3ds' }));
    expect(again.replayed).toBe(true);
    expect(again.body).toMatchObject({ action: { type: 'three_ds' } });
    expect(s.gateway.chargeCalls).toBe(1);
  });

  it('al completar el 3DS reenvía el mismo token con los parámetros y aprueba: matrícula única', async () => {
    const { s, confirm, body } = await pending3ds();
    const out = await confirm.execute(body());
    expect(out.status).toBe(200);
    expect(out.body).toMatchObject({ purchase: { status: 'PAID' } });
    expect(s.gateway.chargeCalls).toBe(2);
    expect(s.gateway.lastRequest?.token).toBe('tok_3ds');
    expect(s.gateway.lastRequest?.authentication3DS).toEqual(params);
    expect(s.store.enrollments.size).toBe(1);
    expect([...s.store.payments.values()][0]!.threeDsRequired).toBe(false);
  });

  it('confirmar dos veces (doble clic) cobra una sola vez', async () => {
    const { s, confirm, body } = await pending3ds();
    const [a, b] = await Promise.allSettled([confirm.execute(body()), confirm.execute(body())]);
    const ok = [a, b].filter((r) => r.status === 'fulfilled');
    expect(ok).toHaveLength(1);
    expect(s.gateway.chargeCalls).toBe(2); // el original + un solo reenvío
    expect(s.store.enrollments.size).toBe(1);
    const failed = [a, b].find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect((failed.reason as DomainError).code).toBe('PURCHASE_NOT_PENDING');
  });

  it('con otro token distinto del original: PAYMENT_TOKEN_MISMATCH y no se cobra', async () => {
    const { s, confirm, body } = await pending3ds();
    expect(await code(confirm.execute(body({ paymentToken: 'tok_otro' })))).toBe(
      'PAYMENT_TOKEN_MISMATCH',
    );
    expect(s.gateway.chargeCalls).toBe(1);
  });

  it('un pago ajeno no existe para otro usuario; uno que no espera 3DS no se confirma', async () => {
    const { s, confirm, body } = await pending3ds();
    expect(await code(confirm.execute(body({ userId: OTHER })))).toBe('NOT_FOUND');
    // Un pago que ya no espera 3DS (aprobado) no se puede confirmar.
    await confirm.execute(body());
    expect(await code(confirm.execute(body()))).toBe('PURCHASE_NOT_PENDING');
    expect(s.gateway.chargeCalls).toBe(2);
  });

  it('si el banco rechaza tras el 3DS: 402 y sin matrícula', async () => {
    const { s, confirm, body } = await pending3ds();
    s.gateway.rejectNext3ds = true;
    const out = await confirm.execute(body());
    expect(out.status).toBe(402);
    expect([...s.store.payments.values()][0]!.status).toBe('REJECTED');
    expect(s.store.enrollments.size).toBe(0);
  });

  it('un nuevo intento reemplaza un 3DS abandonado (no se cobró) sin esperar 15 minutos', async () => {
    const { s, payment } = await pending3ds();
    s.store.addCoupon({ code: 'DIEZ', discountPct: 10 });
    const retry = await s.useCase.execute(
      s.input({ paymentToken: 'tok_ok', idempotencyKey: 'key-0002-abcd' }),
    );
    expect(retry.status).toBe(201);
    const old = s.store.payments.get(payment.id)!;
    expect(old.status).toBe('EXPIRED');
    expect(old.rejectReason).toMatch(/nuevo intento|reemplaz/i);
    expect(s.store.enrollments.size).toBe(1);
    expect(s.gateway.chargeCalls).toBe(2);
  });

  it('un pago pendiente SIN 3DS (resultado desconocido) nunca se reemplaza: sigue siendo PURCHASE_PENDING', async () => {
    const s = setup();
    s.gateway.singleUseTokens = true;
    expect((await s.useCase.execute(s.input({ paymentToken: 'tok_timeout' }))).status).toBe(202);
    expect(
      await code(
        s.useCase.execute(s.input({ paymentToken: 'tok_ok', idempotencyKey: 'key-0002-abcd' })),
      ),
    ).toBe('PURCHASE_PENDING');
    expect(s.gateway.chargeCalls).toBe(1);
  });

  it('autenticación abandonada: a los 15 minutos el pago expira y se puede volver a intentar', async () => {
    const { s } = await pending3ds();
    s.clock.advance(14 * 60_000);
    expect((await s.resolver.reconcileBatch(0)).resolved).toBe(0);
    s.clock.advance(2 * 60_000);
    expect((await s.resolver.reconcileBatch(0)).resolved).toBe(1);
    const p = [...s.store.payments.values()][0]!;
    expect(p.status).toBe('EXPIRED');
    expect(p.rejectReason).toMatch(/banco|verificaci/i);
  });
});

describe('datos del alumno para el antifraude', () => {
  it('la compra pasa el nombre del perfil a la pasarela (partido en nombres y apellidos)', async () => {
    const s = setup();
    await s.useCase.execute(s.input({ payerName: 'Luis Alberto Ramos Ccoicca' }));
    expect(s.gateway.lastRequest?.payer).toEqual({
      firstName: 'Luis Alberto',
      lastName: 'Ramos Ccoicca',
    });
  });

  it('sin nombre en el token no se envía ningún dato del alumno y la compra sigue', async () => {
    const s = setup();
    const out = await s.useCase.execute(s.input());
    expect(out.status).toBe(201);
    expect(s.gateway.lastRequest?.payer).toBeUndefined();
  });

  it('el reenvío tras 3DS también lleva el nombre', async () => {
    const s = setup();
    s.gateway.singleUseTokens = true;
    await s.useCase.execute(s.input({ paymentToken: 'tok_3ds', payerName: 'Ana Quispe' }));
    const payment = [...s.store.payments.values()][0]!;
    const confirm = new ConfirmThreeDsUseCase({
      uow: s.store,
      reader: s.store,
      gateway: s.gateway,
      clock: s.clock,
      logger: silentLogger,
    });
    await confirm.execute({
      userId: USER,
      paymentId: payment.id,
      paymentToken: 'tok_3ds',
      email: 'ana@example.com',
      parameters3DS: { eci: '05' },
      payerName: 'Ana Quispe',
      requestId: 'r',
    });
    expect(s.gateway.lastRequest?.payer).toEqual({ firstName: 'Ana', lastName: 'Quispe' });
  });
});
