import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { OutboxEntry } from '../../src/application/ports/outbox.js';
import { OutboxRelay } from '../../src/infrastructure/outbox/outbox-relay.js';
import { RedisCacheInvalidator } from '../../src/infrastructure/redis/cache-invalidator.js';
import { RedisStreamEventPublisher } from '../../src/infrastructure/redis/event-publisher.js';
import { FakeCdnPurger, FakeLogger } from '../support/fakes/index.js';
import { startHarness, type Harness } from './helpers/harness.js';

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h.stop();
});
beforeEach(async () => {
  await h.reset();
});

const clock = { now: () => new Date() };
function makeRelay(over: Partial<ConstructorParameters<typeof OutboxRelay>[0]> = {}) {
  const purger = new FakeCdnPurger();
  const logger = new FakeLogger();
  const relay = new OutboxRelay({
    store: h.container.outbox,
    invalidator: new RedisCacheInvalidator(h.redis),
    purger,
    events: new RedisStreamEventPublisher(h.redis),
    logger,
    clock,
    publicBaseUrl: 'https://eis.unsch.edu.pe',
    purgeMode: 'url',
    ...over,
  });
  return { relay, purger, logger };
}
const rows = () =>
  h.db.write.$queryRaw<
    Array<{ id: bigint; attempts: number; processed_at: Date | null; last_error: string | null }>
  >`SELECT id, attempts, processed_at, last_error FROM catalog.outbox ORDER BY id`;

const eventEntry = (n: number): OutboxEntry => ({
  kind: 'event',
  payload: {
    type: 'course.published',
    occurredAt: new Date().toISOString(),
    requestId: `req-${n}`,
    payload: { courseId: `c-${n}`, slug: `curso-${n}` },
  },
});

describe('outbox con PostgreSQL y Redis reales', () => {
  it('una fila cache incrementa las versiones de Redis y purga las URLs', async () => {
    const { relay, purger } = makeRelay();
    await h.container.outbox.add([
      {
        kind: 'cache',
        payload: {
          list: true,
          slugs: ['sql-basico-a1b2c3'],
          categories: true,
          categorySlug: 'datos',
          requestId: 'req-1',
        },
      },
    ]);
    expect(await relay.runOnce()).toEqual({ processed: 1, failed: 0 });
    expect(await h.redis.get('courses:list:ver')).toBe('1');
    expect(await h.redis.get('course:sql-basico-a1b2c3:ver')).toBe('1');
    expect(await h.redis.get('catalog:categories:ver')).toBe('1');
    expect(purger.calls.flatMap((c) => c.urls)).toContain(
      'https://eis.unsch.edu.pe/api/catalog/courses/sql-basico-a1b2c3',
    );
    expect((await rows())[0]!.processed_at).not.toBeNull();
  });

  it('una fila event publica en catalog:events con type, occurredAt, requestId y payload', async () => {
    const { relay } = makeRelay();
    await h.container.outbox.add([eventEntry(1)]);
    await relay.runOnce();
    const [entry] = await h.redis.xrange('catalog:events', '-', '+');
    const f = entry![1];
    const get = (k: string) => f[f.indexOf(k) + 1];
    expect(get('type')).toBe('course.published');
    expect(get('requestId')).toBe('req-1');
    expect(Date.parse(get('occurredAt')!)).not.toBeNaN();
    expect(JSON.parse(get('payload')!)).toEqual({ courseId: 'c-1', slug: 'curso-1' });
  });

  it('dos relés a la vez no duplican efectos (SKIP LOCKED y arriendo)', async () => {
    await h.container.outbox.add(Array.from({ length: 30 }, (_, i) => eventEntry(i)));
    const a = makeRelay({ batchSize: 7 }).relay;
    const b = makeRelay({ batchSize: 7 }).relay;
    const drain = async (r: OutboxRelay) => {
      for (let i = 0; i < 10; i++) await r.runOnce();
    };
    await Promise.all([drain(a), drain(b)]);
    expect(await h.redis.xlen('catalog:events')).toBe(30);
    expect((await rows()).every((r) => r.processed_at !== null)).toBe(true);
  });

  it('las filas que quedaron arrendadas por un relé caído se procesan cuando vence el arriendo', async () => {
    await h.container.outbox.add([eventEntry(1), eventEntry(2)]);
    // un relé toma las filas con arriendo corto y "muere" sin procesarlas
    const claimed = await h.container.outbox.claim(10, 300, new Date());
    expect(claimed).toHaveLength(2);
    const { relay } = makeRelay();
    expect((await relay.runOnce()).processed).toBe(0); // aún arrendadas
    await new Promise((r) => setTimeout(r, 400));
    expect((await relay.runOnce()).processed).toBe(2);
    expect(await h.redis.xlen('catalog:events')).toBe(2);
  });

  it('si Redis falla reintenta sin perder la fila y la procesa al recuperarse', async () => {
    let fail = true;
    const real = new RedisStreamEventPublisher(h.redis);
    const flaky = {
      publish: async (e: Parameters<typeof real.publish>[0]) => {
        if (fail) throw new Error('Redis no responde');
        return real.publish(e);
      },
    };
    const { relay } = makeRelay({ events: flaky, backoff: () => 50 });
    await h.container.outbox.add([eventEntry(1)]);
    expect(await relay.runOnce()).toEqual({ processed: 0, failed: 1 });
    const [afterFail] = await rows();
    expect(afterFail).toMatchObject({ attempts: 1, processed_at: null });
    expect(afterFail!.last_error).toMatch(/Redis no responde/);
    fail = false;
    await new Promise((r) => setTimeout(r, 120));
    expect(await relay.runOnce()).toEqual({ processed: 1, failed: 0 });
    expect(await h.redis.xlen('catalog:events')).toBe(1);
  });

  it('oldestPendingAgeMs y deleteProcessedBefore funcionan con la base real', async () => {
    const { relay } = makeRelay();
    expect(await h.container.outbox.oldestPendingAgeMs(new Date())).toBeNull();
    await h.container.outbox.add([eventEntry(1)]);
    expect(
      await h.container.outbox.oldestPendingAgeMs(new Date(Date.now() + 5_000)),
    ).toBeGreaterThanOrEqual(5_000);
    await relay.runOnce();
    expect(await h.container.outbox.deleteProcessedBefore(new Date(Date.now() - 60_000))).toBe(0);
    expect(await h.container.outbox.deleteProcessedBefore(new Date(Date.now() + 60_000))).toBe(1);
  });
});
