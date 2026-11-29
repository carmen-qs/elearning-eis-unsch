import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ProjectedEnrollmentChecker } from '../../src/infrastructure/enrollment/projected-enrollment-checker.js';
import {
  PURCHASE_STREAM,
  PurchaseEventsConsumer,
} from '../../src/infrastructure/enrollment/purchase-events-consumer.js';
import { FakeLogger } from '../support/fakes/index.js';
import { startHarness, type Harness } from './helpers/harness.js';

let h: Harness;
beforeAll(async () => {
  h = await startHarness({ ENROLLMENT_CHECKER: 'projected' });
});
afterAll(async () => {
  await h.stop();
});
beforeEach(async () => {
  await h.reset();
});

const publish = (
  type: string,
  payload: Record<string, unknown>,
  occurredAt = new Date().toISOString(),
) =>
  h.redis.xadd(
    PURCHASE_STREAM,
    '*',
    'type',
    type,
    'occurredAt',
    occurredAt,
    'requestId',
    'r',
    'payload',
    JSON.stringify(payload),
  );
const consumer = (
  name = 'c1',
  over: Partial<ConstructorParameters<typeof PurchaseEventsConsumer>[0]> = {},
) =>
  new PurchaseEventsConsumer({
    redis: h.redis.duplicate(),
    db: h.db.write,
    logger: new FakeLogger(),
    consumerName: name,
    ...over,
  });
const checker = () => new ProjectedEnrollmentChecker(h.container.reads, { now: () => new Date() });
const rows = () =>
  h.db.write.$queryRawUnsafe<Array<{ user_id: string }>>('SELECT user_id FROM catalog.enrollments');

describe('proyección de inscripciones (purchase:events)', () => {
  it('enrollment.created habilita al estudiante; es idempotente', async () => {
    const userId = randomUUID();
    const courseId = randomUUID();
    const base = {
      enrollmentId: randomUUID(),
      userId,
      courseId,
      courseSlug: 'x',
      type: 'PAID',
      expiresAt: null,
      enrolledAt: new Date().toISOString(),
    };
    await publish('enrollment.created', base);
    await publish('enrollment.created', base); // duplicado (al-menos-una-vez)
    await publish('payment.confirmed', { paymentId: randomUUID(), userId, courseId }); // se ignora
    const c = consumer();
    expect(await c.runOnce()).toBe(3);
    await c.stop();
    expect(await rows()).toHaveLength(1);
    expect(await checker().isEnrolled(userId, courseId)).toBe(true);
    expect(await checker().hasEnrollments(courseId)).toBe(true);
    expect(await checker().isEnrolled(randomUUID(), courseId)).toBe(false);
  });

  it('una inscripción gratuita deja de contar al vencer (aun sin el evento) y con enrollment.expired', async () => {
    const userId = randomUUID();
    const courseId = randomUUID();
    await publish('enrollment.created', {
      userId,
      courseId,
      type: 'FREE',
      expiresAt: new Date(Date.now() + 1500).toISOString(),
    });
    const c = consumer();
    await c.runOnce();
    expect(await checker().isEnrolled(userId, courseId)).toBe(true);
    await new Promise((r) => setTimeout(r, 1700));
    expect(await checker().isEnrolled(userId, courseId)).toBe(false);
    expect(await checker().hasEnrollments(courseId)).toBe(false);
    // y el evento de cierre explícito
    const u2 = randomUUID();
    await publish('enrollment.created', {
      userId: u2,
      courseId,
      type: 'FREE',
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    });
    await c.runOnce();
    expect(await checker().isEnrolled(u2, courseId)).toBe(true);
    await publish('enrollment.expired', {
      userId: u2,
      courseId,
      expiredAt: new Date(Date.now() - 1000).toISOString(),
    });
    await c.runOnce();
    await c.stop();
    expect(await checker().isEnrolled(u2, courseId)).toBe(false);
  });

  it('el vencimiento que llega antes que la creación no concede acceso', async () => {
    const userId = randomUUID();
    const courseId = randomUUID();
    await publish('enrollment.expired', {
      userId,
      courseId,
      expiredAt: new Date(Date.now() - 1000).toISOString(),
    });
    await publish('enrollment.created', {
      userId,
      courseId,
      type: 'FREE',
      expiresAt: new Date(Date.now() - 2000).toISOString(),
    });
    const c = consumer();
    await c.runOnce();
    await c.stop();
    expect(await checker().isEnrolled(userId, courseId)).toBe(false);
  });

  it('dos consumidores del grupo no procesan el mismo mensaje y XACK deja el grupo sin pendientes', async () => {
    for (let i = 0; i < 20; i++)
      await publish('enrollment.created', {
        userId: randomUUID(),
        courseId: randomUUID(),
        type: 'PAID',
        expiresAt: null,
      });
    const a = consumer('a', { batchSize: 7 });
    const b = consumer('b', { batchSize: 7 });
    let total = 0;
    for (let i = 0; i < 6; i++)
      total += (await Promise.all([a.runOnce(), b.runOnce()])).reduce((x, y) => x + y, 0);
    await a.stop();
    await b.stop();
    expect(total).toBe(20);
    expect(await rows()).toHaveLength(20);
    const pending = (await h.redis.xpending(PURCHASE_STREAM, 'catalog')) as [number, ...unknown[]];
    expect(pending[0]).toBe(0);
  });

  it('un consumidor caído deja pendientes que otro reclama', async () => {
    const userId = randomUUID();
    const courseId = randomUUID();
    await publish('enrollment.created', { userId, courseId, type: 'PAID', expiresAt: null });
    // "lee" sin confirmar (como un proceso que muere antes del XACK)
    await h.redis
      .xgroup('CREATE', PURCHASE_STREAM, 'catalog', '0', 'MKSTREAM')
      .catch(() => undefined);
    await h.redis.xreadgroup(
      'GROUP',
      'catalog',
      'muerto',
      'COUNT',
      10,
      'STREAMS',
      PURCHASE_STREAM,
      '>',
    );
    expect(await rows()).toHaveLength(0);
    const c = consumer('vivo', { claimIdleMs: 0 });
    expect(await c.runOnce()).toBe(1);
    await c.stop();
    expect(await checker().isEnrolled(userId, courseId)).toBe(true);
  });

  it('un mensaje malformado se descarta sin bloquear el grupo', async () => {
    await h.redis.xadd(
      PURCHASE_STREAM,
      '*',
      'type',
      'enrollment.created',
      'occurredAt',
      'x',
      'requestId',
      'r',
      'payload',
      '{no es json',
    );
    const userId = randomUUID();
    const courseId = randomUUID();
    await publish('enrollment.created', { userId, courseId, type: 'PAID', expiresAt: null });
    const c = consumer();
    await c.runOnce();
    await c.stop();
    expect(await checker().isEnrolled(userId, courseId)).toBe(true);
  });
});
