import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './helpers/harness.js';

let h: Harness;
beforeAll(async () => {
  h = await startHarness({ PURCHASE_RATE_LIMIT: '1000' });
});
afterAll(async () => {
  await h?.stop();
});
beforeEach(async () => {
  await h.reset();
  h.courses.add({ slug: 'algoritmos', priceCents: 20_000 });
});

const in30d = () => new Date(Date.now() + 30 * 86_400_000).toISOString();
const createCoupon = (token: string, over: object = {}) =>
  request(h.app)
    .post('/coupons')
    .set('Authorization', `Bearer ${token}`)
    .send({ code: 'VERANO', discountPct: 25, validUntil: in30d(), maxUses: 5, ...over });
const buy = (token: string, over: object = {}, key = randomUUID()) =>
  request(h.app)
    .post('/purchases')
    .set('Authorization', `Bearer ${token}`)
    .set('Idempotency-Key', key)
    .send({ courseSlug: 'algoritmos', paymentToken: 'tok_ok', email: 'a@b.pe', ...over });
const used = async (code: string) =>
  Number(
    (
      await h.db.$queryRawUnsafe<Array<{ n: number }>>(
        `SELECT used_count AS n FROM purchase.coupons WHERE code='${code}'`,
      )
    )[0]?.n,
  );

describe('Cupones (Dirección)', () => {
  it('crea, lista y desactiva con auditoría', async () => {
    const d = await h.director();
    const res = await createCoupon(d.token, { code: 'verano-26' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      code: 'VERANO-26',
      discountPct: 25,
      usedCount: 0,
      active: true,
    });
    const list = await request(h.app).get('/coupons').set('Authorization', `Bearer ${d.token}`);
    expect(list.body.total).toBe(1);
    const off = await request(h.app)
      .post(`/coupons/${res.body.id}/deactivate`)
      .set('Authorization', `Bearer ${d.token}`);
    expect(off.body.active).toBe(false);
    const audit = await h.db.$queryRawUnsafe<Array<{ action: string; actor_id: string }>>(
      'SELECT action, actor_id FROM purchase.audit_logs ORDER BY id',
    );
    expect(audit.map((a) => a.action)).toEqual(['coupon.created', 'coupon.deactivated']);
    expect(audit[0]?.actor_id).toBe(d.sub);
  });

  it('403 si no es Dirección, 401 sin token, 409 duplicado, 400 inválido, 404 inexistente', async () => {
    const d = await h.director();
    expect((await createCoupon((await h.student()).token)).status).toBe(403);
    expect((await createCoupon((await h.teacher()).token)).status).toBe(403);
    expect((await request(h.app).post('/coupons').send({})).status).toBe(401);
    expect(
      (
        await request(h.app)
          .get('/coupons')
          .set('Authorization', `Bearer ${(await h.student()).token}`)
      ).status,
    ).toBe(403);
    await createCoupon(d.token);
    expect((await createCoupon(d.token, { code: 'verano' })).body.error.code).toBe(
      'COUPON_CODE_TAKEN',
    );
    expect((await createCoupon(d.token, { code: 'X', discountPct: 0 })).status).toBe(400);
    expect((await createCoupon(d.token, { code: 'OTRO', discountPct: 101 })).status).toBe(400);
    expect(
      (
        await createCoupon(d.token, {
          code: 'OTRO',
          validUntil: new Date(Date.now() - 1000).toISOString(),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(h.app)
          .post(`/coupons/${randomUUID()}/deactivate`)
          .set('Authorization', `Bearer ${d.token}`)
      ).status,
    ).toBe(404);
  });
});

describe('Compra con cupón', () => {
  it('cotiza sin consumir y cobra con descuento consumiendo un uso', async () => {
    const d = await h.director();
    await createCoupon(d.token);
    const s = await h.student();
    const quote = await request(h.app)
      .post('/purchases/quote')
      .set('Authorization', `Bearer ${s.token}`)
      .send({ courseSlug: 'algoritmos', couponCode: 'verano' });
    expect(quote.body).toEqual({
      courseSlug: 'algoritmos',
      currency: 'PEN',
      originalAmountCents: 20_000,
      discountPct: 25,
      amountCents: 15_000,
    });
    expect(await used('VERANO')).toBe(0);
    const res = await buy(s.token, { couponCode: ' verano ' });
    expect(res.status).toBe(201);
    expect(res.body.purchase).toMatchObject({
      amountCents: 15_000,
      originalAmountCents: 20_000,
      couponCode: 'VERANO',
    });
    expect(await used('VERANO')).toBe(1);
  });

  it('cupón agotado, vencido, desactivado o inexistente: 409 y sin cobrar', async () => {
    const d = await h.director();
    await createCoupon(d.token, { code: 'UNO', maxUses: 1 });
    const off = await createCoupon(d.token, { code: 'APAGADO' });
    await request(h.app)
      .post(`/coupons/${off.body.id}/deactivate`)
      .set('Authorization', `Bearer ${d.token}`);
    await createCoupon(d.token, { code: 'VIEJO' });
    await h.db.$executeRawUnsafe(
      `UPDATE purchase.coupons SET valid_from = now() - interval '2 days', valid_until = now() - interval '1 day' WHERE code = 'VIEJO'`,
    );
    const a = await h.student();
    expect((await buy(a.token, { couponCode: 'UNO' })).status).toBe(201);
    const b = await h.student();
    expect((await buy(b.token, { couponCode: 'UNO' })).body.error.code).toBe('COUPON_EXHAUSTED');
    expect((await buy(b.token, { couponCode: 'APAGADO' })).body.error.code).toBe('COUPON_INACTIVE');
    expect((await buy(b.token, { couponCode: 'VIEJO' })).body.error.code).toBe('COUPON_EXPIRED');
    expect((await buy(b.token, { couponCode: 'NOPE' })).body.error.code).toBe('COUPON_NOT_FOUND');
    expect(h.gateway.chargeCalls).toBe(1);
  });

  it('SC-004: un cupón de 3 usos con 20 compradores simultáneos nunca se consume de más', async () => {
    const d = await h.director();
    await createCoupon(d.token, { code: 'TRES', maxUses: 3 });
    const students = await Promise.all(Array.from({ length: 20 }, () => h.student()));
    const rs = await Promise.all(students.map((s) => buy(s.token, { couponCode: 'TRES' })));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(3);
    expect(
      rs.filter((r) => r.status === 409 && r.body.error.code === 'COUPON_EXHAUSTED'),
    ).toHaveLength(17);
    expect(await used('TRES')).toBe(3);
  });

  it('el rechazo de la pasarela libera el uso del cupón', async () => {
    const d = await h.director();
    await createCoupon(d.token, { code: 'UNO', maxUses: 1 });
    const s = await h.student();
    expect((await buy(s.token, { couponCode: 'UNO', paymentToken: 'tok_declined' })).status).toBe(
      402,
    );
    expect(await used('UNO')).toBe(0);
    expect((await buy(s.token, { couponCode: 'UNO' })).status).toBe(201);
    expect(await used('UNO')).toBe(1);
  });

  it('cupón del 100 %: se inscribe sin llamar a la pasarela', async () => {
    const d = await h.director();
    await createCoupon(d.token, { code: 'BECA', discountPct: 100 });
    const s = await h.student();
    const res = await buy(s.token, { couponCode: 'BECA' });
    expect(res.status).toBe(201);
    expect(res.body.purchase.amountCents).toBe(0);
    expect(res.body.enrollment.hasAccess).toBe(true);
    expect(h.gateway.chargeCalls).toBe(0);
  });

  it('cotizar curso gratuito o inexistente falla; cuerpo inválido 400', async () => {
    const s = await h.student();
    h.courses.add({ slug: 'gratis', modality: 'free_limited', priceCents: null });
    const q = (b: object) =>
      request(h.app).post('/purchases/quote').set('Authorization', `Bearer ${s.token}`).send(b);
    expect((await q({ courseSlug: 'gratis' })).status).toBe(422);
    expect((await q({ courseSlug: 'nada' })).status).toBe(404);
    expect((await q({})).status).toBe(400);
    expect(
      (await request(h.app).post('/purchases/quote').send({ courseSlug: 'algoritmos' })).status,
    ).toBe(401);
  });
});

describe('Cotización: límite de tasa', () => {
  it('429 tras agotar el límite (no se pueden adivinar cupones)', async () => {
    const s = await h.student();
    await h.container.redis.set(`purchase:rl:{${s.sub}}:quote`, '1000', 'EX', 300);
    const res = await request(h.app)
      .post('/purchases/quote')
      .set('Authorization', `Bearer ${s.token}`)
      .send({ courseSlug: 'algoritmos', couponCode: 'ADIVINA' });
    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBeDefined();
  });
});
