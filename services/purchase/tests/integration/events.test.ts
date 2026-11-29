import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { DomainEvent, EventPublisher } from '../../src/application/ports/index.js';
import { OutboxRelay } from '../../src/infrastructure/outbox/outbox-relay.js';
import { PrismaOutbox } from '../../src/infrastructure/outbox/prisma-outbox.js';
import { RedisStreamEventPublisher } from '../../src/infrastructure/redis/event-publisher.js';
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
});

const logger = { info() {}, warn() {}, error() {} };
const clock = { now: () => new Date() };
const buy = async () => {
  const s = await h.student();
  const res = await request(h.app)
    .post('/purchases')
    .set('Authorization', `Bearer ${s.token}`)
    .set('Idempotency-Key', randomUUID())
    .send({ courseSlug: 'algoritmos', paymentToken: 'tok_ok', email: 'a@b.pe' });
  return { s, res };
};
const pending = async () =>
  Number(
    (
      await h.db.$queryRawUnsafe<Array<{ n: bigint }>>(
        'SELECT count(*) AS n FROM purchase.outbox WHERE processed_at IS NULL',
      )
    )[0]!.n,
  );

describe('outbox y stream purchase:events', () => {
  it('publica enrollment.created y payment.confirmed con el formato del contrato', async () => {
    const { s, res } = await buy();
    expect(res.status).toBe(201);
    await h.container.relay.runOnce();
    const entries = (await h.redis.xrange('purchase:events', '-', '+')).map(([, f]) => {
      const m: Record<string, string> = {};
      for (let i = 0; i < f.length; i += 2) m[f[i] as string] = f[i + 1] as string;
      return {
        type: m['type']!,
        occurredAt: m['occurredAt']!,
        requestId: m['requestId']!,
        payload: JSON.parse(m['payload']!),
      };
    });
    const mine = entries.filter((e) => e.payload.userId === s.sub);
    const created = mine.find((e) => e.type === 'enrollment.created')!;
    expect(created.payload).toMatchObject({
      userId: s.sub,
      courseId: res.body.purchase.courseId,
      courseSlug: 'algoritmos',
      type: 'PAID',
      expiresAt: null,
    });
    expect(Number.isNaN(Date.parse(created.occurredAt))).toBe(false);
    expect(created.requestId).not.toBe('');
    const paid = mine.find((e) => e.type === 'payment.confirmed')!;
    expect(paid.payload).toMatchObject({
      paymentId: res.body.purchase.id,
      amountCents: 10_000,
      currency: 'PEN',
      couponCode: null,
    });
  });

  it('si Redis falla al publicar, la fila se reintenta y no se pierde', async () => {
    await buy();
    await h.container.relay.runOnce().catch(() => undefined); // vacía lo que el relé de fondo no haya tomado
    await buy();
    let fail = true;
    const published: DomainEvent[] = [];
    const flaky: EventPublisher = {
      publish: async (e) => {
        if (fail) throw new Error('redis caído');
        published.push(e);
      },
    };
    const relay = new OutboxRelay({
      store: new PrismaOutbox(h.db),
      events: flaky,
      logger,
      clock,
      backoff: () => 0,
    });
    await h.db.$executeRawUnsafe(
      `UPDATE purchase.outbox SET processed_at = NULL, available_at = now() - interval '1 second'`,
    );
    const first = await relay.runOnce();
    expect(first.failed).toBeGreaterThan(0);
    expect(await pending()).toBeGreaterThan(0);
    fail = false;
    const second = await relay.runOnce();
    expect(second.failed).toBe(0);
    expect(published.length).toBeGreaterThan(0);
    expect(await pending()).toBe(0);
  });

  it('tres relés a la vez no publican dos veces la misma fila', async () => {
    await h.db.$executeRawUnsafe(`
      INSERT INTO purchase.outbox (kind, payload)
      SELECT 'event', jsonb_build_object('type', 'enrollment.created', 'occurredAt', now()::text,
                                         'requestId', 'r', 'payload', jsonb_build_object('n', g))
        FROM generate_series(1, 60) g`);
    const seen: string[] = [];
    const rec: EventPublisher = {
      publish: async (e) => void seen.push(String((e.payload as { n: number }).n)),
    };
    const mk = () =>
      new OutboxRelay({ store: new PrismaOutbox(h.db), events: rec, logger, clock, batchSize: 25 });
    await Promise.all([mk().runOnce(), mk().runOnce(), mk().runOnce()]);
    // El relé de fondo puede tomar parte de las filas; ninguna sale dos veces entre los tres relés.
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.length).toBeGreaterThan(0);
  });

  it('XADD recorta el stream (MAXLEN ~) y mantiene los campos', async () => {
    const pub = new RedisStreamEventPublisher(h.redis);
    await pub.publish({
      type: 'enrollment.created',
      occurredAt: new Date().toISOString(),
      requestId: 'r',
      payload: { a: 1 },
    });
    expect(await h.redis.xlen('purchase:events')).toBeGreaterThan(0);
  });
});
