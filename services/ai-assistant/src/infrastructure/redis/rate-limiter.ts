import { randomUUID } from 'node:crypto';
import type { Redis } from '@eis/shared';
import type { RateLimiter } from '../../application/ports/index.js';

const WINDOW_MS = 3_600_000;

/** Ventana deslizante de 1 h por estudiante, atómica (script Lua sobre un ZSET de marcas de tiempo). */
const HIT = `
local now = tonumber(ARGV[1]); local win = tonumber(ARGV[2]); local limit = tonumber(ARGV[3])
redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, now - win)
if redis.call('ZCARD', KEYS[1]) >= limit then
  local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
  return {0, tonumber(oldest[2]) + win - now}
end
redis.call('ZADD', KEYS[1], now, ARGV[4])
redis.call('PEXPIRE', KEYS[1], win)
return {1, 0}
`;

export const rateKey = (userId: string) => `ai:rl:${userId}`;

export class RedisSlidingWindowLimiter implements RateLimiter {
  constructor(
    private readonly redis: Redis,
    private readonly limit: number,
  ) {}
  async hit(userId: string, now: Date) {
    const [ok, wait] = (await this.redis.eval(
      HIT,
      1,
      rateKey(userId),
      String(now.getTime()),
      String(WINDOW_MS),
      String(this.limit),
      `${now.getTime()}-${randomUUID().slice(0, 8)}`,
    )) as [number, number];
    return {
      allowed: ok === 1,
      retryAfterSeconds: ok === 1 ? 0 : Math.max(1, Math.ceil(wait / 1000)),
    };
  }
}
