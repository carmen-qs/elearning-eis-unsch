import { beforeEach, describe, expect, it } from 'vitest';
import type { OutboxEntry } from '../../../src/application/ports/outbox.js';
import { OutboxRelay } from '../../../src/infrastructure/outbox/outbox-relay.js';
import {
  FakeCacheInvalidator,
  FakeCdnPurger,
  FakeClock,
  FakeEventPublisher,
  FakeLogger,
  FakeOutbox,
} from '../../support/fakes/index.js';

let clock: FakeClock;
let store: FakeOutbox;
let invalidator: FakeCacheInvalidator;
let purger: FakeCdnPurger;
let events: FakeEventPublisher;
let logger: FakeLogger;
let relay: OutboxRelay;

const cache = (slug: string): OutboxEntry => ({
  kind: 'cache',
  payload: { list: true, slugs: [slug], categorySlug: 'datos', requestId: 'req-1' },
});
const event = (reviewId: string): OutboxEntry => ({
  kind: 'event',
  payload: {
    type: 'course.reviewed',
    occurredAt: '2026-12-01T10:00:00.000Z',
    requestId: 'req-2',
    payload: { reviewId },
  },
});

beforeEach(() => {
  clock = new FakeClock();
  store = new FakeOutbox(clock);
  invalidator = new FakeCacheInvalidator();
  purger = new FakeCdnPurger();
  events = new FakeEventPublisher();
  logger = new FakeLogger();
  relay = new OutboxRelay({
    store,
    invalidator,
    purger,
    events,
    logger,
    clock,
    publicBaseUrl: 'https://eis.unsch.edu.pe',
    purgeMode: 'url',
  });
});

describe('OutboxRelay.runOnce', () => {
  it('procesa las filas en orden de inserción y las marca como procesadas', async () => {
    await store.add([cache('a-1'), event('r1'), cache('b-2'), event('r2')]);
    const res = await relay.runOnce();
    expect(res).toEqual({ processed: 4, failed: 0 });
    expect(store.pending()).toHaveLength(0);
    expect(invalidator.bumps.map((b) => b.slugs?.[0])).toEqual(['a-1', 'b-2']);
    expect(events.events.map((e) => (e.payload as { reviewId: string }).reviewId)).toEqual([
      'r1',
      'r2',
    ]);
  });

  it('una fila cache invalida las versiones y luego purga el borde (modo url)', async () => {
    await store.add([cache('a-1')]);
    await relay.runOnce();
    expect(invalidator.bumps).toEqual([
      expect.objectContaining({ list: true, slugs: ['a-1'], categorySlug: 'datos' }),
    ]);
    const urls = purger.calls.flatMap((c) => c.urls);
    expect(urls).toContain('https://eis.unsch.edu.pe/api/catalog/courses/a-1');
    expect(urls).toContain('https://eis.unsch.edu.pe/api/catalog/courses?category=datos');
  });

  it('una fila event publica el evento con su tipo, fecha e id de petición', async () => {
    await store.add([event('r1')]);
    await relay.runOnce();
    expect(events.events[0]).toMatchObject({
      type: 'course.reviewed',
      requestId: 'req-2',
      occurredAt: '2026-12-01T10:00:00.000Z',
    });
  });

  it('repetir la ejecución no repite efectos de filas ya procesadas', async () => {
    await store.add([cache('a-1'), event('r1')]);
    await relay.runOnce();
    await relay.runOnce();
    await relay.runOnce();
    expect(invalidator.bumps).toHaveLength(1);
    expect(events.events).toHaveLength(1);
  });

  it('una fila arrendada por otro relé no se vuelve a tomar hasta que venza el arriendo', async () => {
    await store.add([event('r1')]);
    await store.claim(10, 30_000, clock.now()); // otro relé la tomó y aún no termina
    expect((await relay.runOnce()).processed).toBe(0);
    clock.advance(30_001); // el otro relé murió: el arriendo venció
    expect((await relay.runOnce()).processed).toBe(1);
  });

  it('al fallar reintenta con retroceso exponencial y no pierde la fila', async () => {
    await store.add([event('r1')]);
    events.failWith = new Error('Redis caído');
    expect(await relay.runOnce()).toEqual({ processed: 0, failed: 1 });
    expect(store.rows[0]).toMatchObject({
      attempts: 1,
      processedAt: null,
      lastError: 'Redis caído',
    });
    // todavía dentro del retroceso (1 s): no se reintenta
    clock.advance(500);
    expect((await relay.runOnce()).failed).toBe(0);
    // pasado el retroceso se reintenta; vuelve a fallar con un retroceso mayor (2 s)
    clock.advance(600);
    expect((await relay.runOnce()).failed).toBe(1);
    expect(store.rows[0]!.attempts).toBe(2);
    clock.advance(1_000);
    expect((await relay.runOnce()).processed + (await relay.runOnce()).failed).toBe(0);
    // se recupera
    events.failWith = null;
    clock.advance(2_000);
    expect(await relay.runOnce()).toEqual({ processed: 1, failed: 0 });
    expect(store.pending()).toHaveLength(0);
  });

  it('un fallo de una fila no impide procesar las demás del lote', async () => {
    await store.add([cache('a-1'), event('r1'), cache('b-2')]);
    invalidator.failWith = new Error('boom');
    const res = await relay.runOnce();
    expect(res).toEqual({ processed: 1, failed: 2 });
    expect(events.events).toHaveLength(1);
  });

  it('el retroceso exponencial tiene tope de 5 minutos', async () => {
    await store.add([event('r1')]);
    events.failWith = new Error('x');
    for (let i = 0; i < 14; i++) {
      await relay.runOnce();
      clock.advance(6 * 60_000);
    }
    const row = store.rows[0]!;
    expect(row.availableAt.getTime() - (clock.now().getTime() - 6 * 60_000)).toBeLessThanOrEqual(
      5 * 60_000,
    );
  });

  it('registra una alerta si la fila pendiente más antigua supera 60 s', async () => {
    await store.add([event('r1')]);
    events.failWith = new Error('x');
    await relay.runOnce();
    expect(logger.ofLevel('error')).toHaveLength(0);
    clock.advance(61_000);
    await relay.runOnce();
    expect(logger.ofLevel('error').some((l) => /atrasado/i.test(l.msg))).toBe(true);
  });

  it('con el outbox vacío no hace nada ni alerta', async () => {
    expect(await relay.runOnce()).toEqual({ processed: 0, failed: 0 });
    expect(logger.ofLevel('error')).toHaveLength(0);
  });
});

describe('OutboxRelay.purgeProcessed', () => {
  it('elimina las filas procesadas con más de 7 días', async () => {
    await store.add([event('r1')]);
    await relay.runOnce();
    clock.advance(6 * 24 * 3_600_000);
    expect(await relay.purgeProcessed()).toBe(0);
    clock.advance(2 * 24 * 3_600_000);
    expect(await relay.purgeProcessed()).toBe(1);
    expect(store.rows).toHaveLength(0);
  });
});

describe('OutboxRelay start/stop', () => {
  it('start procesa en segundo plano, kick adelanta la ejecución y stop espera a la ejecución en curso', async () => {
    const live = new OutboxRelay({
      store,
      invalidator,
      purger,
      events,
      logger,
      clock,
      publicBaseUrl: 'https://x.pe',
      purgeMode: 'url',
      pollMs: 20,
    });
    live.start();
    await store.add([event('r1')]);
    live.kick();
    await new Promise((r) => setTimeout(r, 120));
    await live.stop();
    expect(events.events).toHaveLength(1);
    await store.add([event('r2')]);
    await new Promise((r) => setTimeout(r, 60));
    expect(events.events).toHaveLength(1); // detenido
  });
});
