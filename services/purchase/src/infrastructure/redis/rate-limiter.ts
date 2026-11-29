import type { Redis } from '@eis/shared';
import type { RateLimiter } from '../../application/ports/index.js';

const WINDOW_SECONDS = 600;

/** Ventana fija: `limit` intentos por usuario cada 10 minutos. */
export class RedisRateLimiter implements RateLimiter {
  constructor(
    private readonly redis: Redis,
    private readonly limit: number,
  ) {}

  async hit(userId: string, scope = 'buy') {
    const key = `purchase:rl:{${userId}}:${scope}`;
    const n = await this.redis.incr(key);
    if (n === 1) await this.redis.expire(key, WINDOW_SECONDS);
    if (n <= this.limit) return { allowed: true, retryAfterSeconds: 0 };
    let ttl = await this.redis.ttl(key);
    if (ttl < 0) {
      await this.redis.expire(key, WINDOW_SECONDS);
      ttl = WINDOW_SECONDS;
    }
    return { allowed: false, retryAfterSeconds: ttl };
  }
}
