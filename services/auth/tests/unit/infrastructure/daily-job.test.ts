import { describe, expect, it, vi } from 'vitest';
import type { Redis } from '@eis/shared';
import { runDailyOnce } from '../../../src/infrastructure/jobs/daily-job.js';

// Spec 017 (T040): con varias réplicas, el trabajo diario corre una sola vez por día (candado en Redis).

function fakeRedis() {
  const keys = new Map<string, string>();
  return {
    keys,
    redis: {
      set: async (k: string, v: string, _ex: 'EX', _ttl: number, _nx: 'NX') => {
        if (keys.has(k)) return null;
        keys.set(k, v);
        return 'OK';
      },
    } as unknown as Redis,
  };
}

describe('runDailyOnce', () => {
  it('solo la réplica que toma el candado ejecuta el trabajo', async () => {
    const { redis, keys } = fakeRedis();
    const fn = vi.fn(async () => 3);
    const logger = { info: vi.fn(), warn: vi.fn() };
    expect(await runDailyOnce(redis, 'expire-invitations', fn, logger)).toBe(true);
    expect(await runDailyOnce(redis, 'expire-invitations', fn, logger)).toBe(false);
    expect(fn).toHaveBeenCalledTimes(1);
    expect([...keys.keys()]).toEqual(['auth:job:expire-invitations']);
  });

  it('si el trabajo falla, lo registra sin tumbar el servicio', async () => {
    const { redis } = fakeRedis();
    const logger = { info: vi.fn(), warn: vi.fn() };
    await runDailyOnce(
      redis,
      'x',
      async () => {
        throw new Error('caído');
      },
      logger,
    );
    expect(logger.warn).toHaveBeenCalledWith(
      { job: 'x', error: 'caído' },
      'trabajo diario fallido',
    );
  });
});
