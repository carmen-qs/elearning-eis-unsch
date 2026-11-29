import type { Redis } from '@eis/shared';
import type { AnswerCache, CachedAnswer } from '../../application/ports/index.js';

const TTL_SECONDS = 24 * 3600;

export class RedisAnswerCache implements AnswerCache {
  constructor(private readonly redis: Redis) {}
  async get(key: string) {
    const raw = await this.redis.get(key);
    return raw ? (JSON.parse(raw) as CachedAnswer) : null;
  }
  async set(key: string, value: CachedAnswer) {
    await this.redis.set(key, JSON.stringify(value), 'EX', TTL_SECONDS);
  }
}
