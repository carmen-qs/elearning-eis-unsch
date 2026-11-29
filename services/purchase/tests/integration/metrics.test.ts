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
  h.courses.add({ slug: 'algoritmos', priceCents: 10_000 });
  const day = 86_400_000;
  h.courses.add({
    slug: 'intro',
    modality: 'free_limited',
    priceCents: null,
    accessWindow: { start: new Date(Date.now() - day), end: new Date(Date.now() + day) },
  });
});

describe('GET /admin/metrics', () => {
  it('la Dirección ve inscripciones, pagos e ingresos agregados', async () => {
    const buy = async (token: string, over: object = {}) =>
      request(h.app)
        .post('/purchases')
        .set('Authorization', `Bearer ${(await h.student()).token}`)
        .set('Idempotency-Key', randomUUID())
        .send({ courseSlug: 'algoritmos', paymentToken: token, email: 'a@b.pe', ...over });
    await buy('tok_ok');
    await buy('tok_ok');
    await buy('tok_declined');
    const free = await h.student();
    await request(h.app)
      .post('/enrollments/free')
      .set('Authorization', `Bearer ${free.token}`)
      .send({ courseSlug: 'intro' });
    const d = await h.director();
    await request(h.app)
      .post('/coupons')
      .set('Authorization', `Bearer ${d.token}`)
      .send({
        code: 'VERANO',
        discountPct: 10,
        validUntil: new Date(Date.now() + 86_400_000).toISOString(),
        maxUses: 5,
      });
    const res = await request(h.app)
      .get('/admin/metrics')
      .set('Authorization', `Bearer ${d.token}`);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body).toEqual({
      enrollments: { total: 3, last7d: 3, paid: 2, free: 1 },
      payments: { paid: 2, pending: 0, rejected: 1 },
      revenueCents: 20_000,
      activeCoupons: 1,
    });
    expect(JSON.stringify(res.body)).not.toMatch(/user|email/i);
  });

  it('401 sin sesión y 403 para estudiantes y docentes', async () => {
    expect((await request(h.app).get('/admin/metrics')).status).toBe(401);
    expect(
      (
        await request(h.app)
          .get('/admin/metrics')
          .set('Authorization', `Bearer ${(await h.student()).token}`)
      ).status,
    ).toBe(403);
    expect(
      (
        await request(h.app)
          .get('/admin/metrics')
          .set('Authorization', `Bearer ${(await h.teacher()).token}`)
      ).status,
    ).toBe(403);
  });
});
