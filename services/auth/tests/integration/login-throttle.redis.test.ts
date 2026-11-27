import { createRedisClient, type Redis } from '@eis/shared';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RedisLoginThrottle } from '../../src/infrastructure/redis/login-throttle.js';

let container: StartedRedisContainer;
let redis: Redis;
beforeAll(async () => {
  container = await new RedisContainer('redis:7-alpine').start();
  redis = createRedisClient(container.getConnectionUrl());
});
afterAll(async () => {
  redis.disconnect();
  await container.stop();
});
beforeEach(async () => {
  await redis.flushdb();
});

const key = { ip: '203.0.113.5', accountKey: 'a'.repeat(64) };

describe('RedisLoginThrottle (ventana 60 s, bloqueo 900 s)', () => {
  it('bloquea al 5.º fallo con TTL de 900 s en las claves de contrato', async () => {
    const t = new RedisLoginThrottle(redis);
    for (let i = 0; i < 4; i++) expect(await t.recordFailure(key)).toEqual({ blocked: false });
    const last = await t.recordFailure(key);
    expect(last).toMatchObject({ blocked: true });
    expect(await t.check(key)).toMatchObject({ blocked: true });
    expect(await redis.ttl(`auth:lock:ip:${key.ip}`)).toBeGreaterThan(890);
    expect(await redis.ttl(`auth:lock:acct:${key.accountKey}`)).toBeGreaterThan(890);
    expect(await redis.ttl(`auth:fail:ip:${key.ip}`)).toBeLessThanOrEqual(60);
  });

  it('bloquea por IP con cuentas distintas, y por cuenta con IP distintas', async () => {
    const t = new RedisLoginThrottle(redis);
    for (let i = 0; i < 5; i++) await t.recordFailure({ ip: key.ip, accountKey: `k${i}` });
    expect(await t.check({ ip: key.ip, accountKey: 'otra' })).toMatchObject({ blocked: true });
    expect(await t.check({ ip: '198.51.100.1', accountKey: 'otra' })).toEqual({ blocked: false });
    for (let i = 0; i < 5; i++) await t.recordFailure({ ip: `10.0.0.${i}`, accountKey: 'victima' });
    expect(await t.check({ ip: '198.51.100.2', accountKey: 'victima' })).toMatchObject({
      blocked: true,
    });
  });

  it('fallos concurrentes no se pierden', async () => {
    const t = new RedisLoginThrottle(redis);
    await Promise.all(Array.from({ length: 5 }, () => t.recordFailure(key)));
    expect(await t.check(key)).toMatchObject({ blocked: true });
  });

  it('la ventana vence: 4 fallos, espera, y el contador empieza de nuevo', async () => {
    const t = new RedisLoginThrottle(redis, 5, 1, 900);
    for (let i = 0; i < 4; i++) await t.recordFailure(key);
    await new Promise((r) => setTimeout(r, 1200));
    expect(await t.recordFailure(key)).toEqual({ blocked: false });
  });

  it('el bloqueo termina solo al vencer su TTL (configurable)', async () => {
    const t = new RedisLoginThrottle(redis, 2, 60, 1);
    await t.recordFailure(key);
    await t.recordFailure(key);
    expect(await t.check(key)).toMatchObject({ blocked: true });
    await new Promise((r) => setTimeout(r, 1300));
    expect(await t.check(key)).toEqual({ blocked: false });
  });

  it('un éxito reinicia solo el contador de la cuenta, no el de la IP', async () => {
    const t = new RedisLoginThrottle(redis);
    for (let i = 0; i < 3; i++) await t.recordFailure(key);
    await t.recordSuccess(key);
    expect(await redis.exists(`auth:fail:acct:${key.accountKey}`)).toBe(0);
    expect(await redis.get(`auth:fail:ip:${key.ip}`)).toBe('3');
  });
});
