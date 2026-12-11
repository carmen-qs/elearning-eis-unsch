import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './helpers/harness.js';

// Spec 018 (US2, US3): Libro de Reclamaciones virtual.

let h: Harness;
beforeAll(async () => {
  h = await startHarness({ COMPLAINT_RATE_LIMIT: '30' });
});
afterAll(async () => {
  await h?.stop();
});
beforeEach(async () => {
  await h.reset();
});

const body = (over: object = {}) => ({
  consumer: {
    name: 'Ana Quispe',
    docType: 'DNI',
    docNumber: '12345678',
    address: 'Jr. Lima 123, Ayacucho',
    phone: '966123456',
    email: 'ana@example.com',
    isMinor: false,
  },
  good: { kind: 'service', amountCents: 4900, description: 'Introducción a SQL' },
  kind: 'reclamo',
  detail: 'No puedo ver la segunda clase desde hace tres días.',
  request: 'Que la habiliten o me devuelvan el pago.',
  accepted: true,
  ...over,
});
const file = (b: object, ip = '203.0.113.10') =>
  request(h.app).post('/complaints').set('X-Forwarded-For', ip).send(b);

describe('POST /complaints', () => {
  it('sin cuenta: 201 con número, plazo y la hoja; evento para la copia por correo', async () => {
    const res = await file(body());
    expect(res.status).toBe(201);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toMatchObject({
      number: expect.stringMatching(/^000001-\d{4}$/),
      kind: 'reclamo',
      consumer: { name: 'Ana Quispe', email: 'ana@example.com' },
      responseDueOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    });
    const [row] = await h.db.$queryRaw<Array<{ payload: { type: string; payload: object } }>>`
      SELECT payload FROM purchase.outbox`;
    expect(row!.payload).toMatchObject({
      type: 'complaint.filed',
      payload: { number: res.body.number, email: 'ana@example.com' },
    });
  });

  it('20 reclamos a la vez reciben 1..20 sin huecos ni duplicados', async () => {
    const all = await Promise.all(
      Array.from({ length: 20 }, (_, i) => file(body(), `203.0.113.${i + 1}`)),
    );
    expect(all.map((r) => r.status)).toEqual(Array(20).fill(201));
    const seqs = all.map((r) => Number(String(r.body.number).slice(0, 6))).sort((a, b) => a - b);
    expect(seqs).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });

  it('400 con el detalle de cada campo, sin consumir número', async () => {
    const res = await file(body({ detail: 'x', accepted: false }));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.map((d: { campo: string }) => d.campo).sort()).toEqual([
      'accepted',
      'detail',
    ]);
    expect((await file(body())).body.number).toMatch(/^000001-/);
  });

  it('registro de solo anexar: no se cambia ni se borra una hoja', async () => {
    await file(body());
    await expect(
      h.db.$executeRawUnsafe(`UPDATE purchase.complaints SET detail = 'otro'`),
    ).rejects.toThrow(/solo anexar/);
    await expect(h.db.$executeRawUnsafe(`DELETE FROM purchase.complaints`)).rejects.toThrow(
      /solo anexar/,
    );
  });

  it('límite por IP: 429 con Retry-After', async () => {
    for (let i = 0; i < 30; i++) expect((await file(body(), '198.51.100.7')).status).toBe(201);
    const res = await file(body(), '198.51.100.7');
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
    expect((await file(body(), '198.51.100.8')).status).toBe(201);
  });
});

describe('GET /director/complaints', () => {
  it('solo la Dirección; más reciente primero, con cursor', async () => {
    for (let i = 0; i < 3; i++) await file(body());
    const d = await h.director();
    const p1 = await request(h.app)
      .get('/director/complaints?limit=2')
      .set('Authorization', `Bearer ${d.token}`);
    expect(p1.status).toBe(200);
    expect(p1.body.items.map((i: { number: string }) => i.number.slice(0, 6))).toEqual([
      '000003',
      '000002',
    ]);
    const p2 = await request(h.app)
      .get(`/director/complaints?limit=2&cursor=${p1.body.nextCursor}`)
      .set('Authorization', `Bearer ${d.token}`);
    expect(p2.body).toMatchObject({ nextCursor: null });
    expect(p2.body.items).toHaveLength(1);

    const s = await h.student();
    expect(
      (await request(h.app).get('/director/complaints').set('Authorization', `Bearer ${s.token}`))
        .status,
    ).toBe(403);
    expect((await request(h.app).get('/director/complaints')).status).toBe(401);
  });
});
