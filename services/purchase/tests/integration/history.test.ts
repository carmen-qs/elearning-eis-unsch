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
  for (const slug of ['a', 'b', 'c']) h.courses.add({ slug });
});

const buy = (token: string, courseSlug: string, paymentToken = 'tok_ok') =>
  request(h.app)
    .post('/purchases')
    .set('Authorization', `Bearer ${token}`)
    .set('Idempotency-Key', randomUUID())
    .send({ courseSlug, paymentToken, email: 'a@b.pe' });
const get = (token: string, path: string) =>
  request(h.app).get(path).set('Authorization', `Bearer ${token}`);

describe('Historial de compras', () => {
  it('lista solo las propias, de la más reciente a la más antigua y paginadas', async () => {
    const s = await h.student();
    const other = await h.student();
    await buy(s.token, 'a');
    await buy(s.token, 'b', 'tok_declined');
    await buy(s.token, 'c');
    await buy(other.token, 'a');
    const page1 = await get(s.token, '/purchases/me?pageSize=2');
    expect(page1.status).toBe(200);
    expect(page1.body.total).toBe(3);
    expect(page1.body.items.map((i: { courseSlug: string }) => i.courseSlug)).toEqual(['c', 'b']);
    const page2 = await get(s.token, '/purchases/me?pageSize=2&page=2');
    expect(
      page2.body.items.map(
        (i: { courseSlug: string; status: string }) => `${i.courseSlug}:${i.status}`,
      ),
    ).toEqual(['a:PAID']);
    expect(page1.body.items[1].status).toBe('REJECTED');
    expect(page1.headers['cache-control']).toBe('no-store');
  });

  it('vacío para quien no compró; detalle de otra persona es 404', async () => {
    const s = await h.student();
    const other = await h.student();
    expect((await get(s.token, '/purchases/me')).body).toMatchObject({ items: [], total: 0 });
    const bought = await buy(other.token, 'a');
    expect((await get(s.token, `/purchases/${bought.body.purchase.id}`)).status).toBe(404);
    expect((await get(other.token, `/purchases/${bought.body.purchase.id}`)).body.status).toBe(
      'PAID',
    );
  });

  it('validación y autorización', async () => {
    const s = await h.student();
    expect((await request(h.app).get('/purchases/me')).status).toBe(401);
    expect((await get((await h.teacher()).token, '/purchases/me')).status).toBe(403);
    expect((await get(s.token, '/purchases/me?pageSize=999')).status).toBe(400);
    expect((await get(s.token, '/purchases/me?page=0')).status).toBe(400);
    expect((await get(s.token, '/purchases/no-es-uuid')).status).toBe(400);
  });
});
