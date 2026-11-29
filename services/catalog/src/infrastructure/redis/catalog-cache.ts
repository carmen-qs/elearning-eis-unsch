import { randomUUID } from 'node:crypto';
import type { Redis } from '@eis/shared';
import type { CatalogCache } from '../../application/ports/catalog-cache.js';

const lockKey = (key: string) => `lock:${key}`;

/** Suelta el candado solo si sigue siendo nuestro (comparación atómica por valor). */
const RELEASE_LUA = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end`;

/** Caché del origen sobre Redis (contracts/redis-and-events.md). */
export class RedisCatalogCache implements CatalogCache {
  constructor(private readonly redis: Redis) {}

  async version(versionKey: string): Promise<number> {
    const v = await this.redis.get(versionKey);
    return v ? Number(v) : 0;
  }

  get(key: string): Promise<string | null> {
    return this.redis.get(key);
  }

  async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    await this.redis.set(key, value, 'EX', ttlSeconds);
  }

  async acquireLock(key: string, ttlMs: number): Promise<string | null> {
    const token = randomUUID();
    const ok = await this.redis.set(lockKey(key), token, 'PX', ttlMs, 'NX');
    return ok === 'OK' ? token : null;
  }

  async releaseLock(key: string, token: string): Promise<void> {
    await this.redis.eval(RELEASE_LUA, 1, lockKey(key), token);
  }
}
