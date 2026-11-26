import type { Redis } from '@eis/shared';
import type { LimitResult, ResendLimiter } from '../../application/ports/resend-limiter.js';
import { RESEND_LIMIT, RESEND_WINDOW_SECONDS } from '../../domain/email-token.js';

// Atómico: cuenta la solicitud y garantiza que la clave tenga TTL.
const HIT = `
local c = redis.call('INCR', KEYS[1])
if c == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
local ttl = redis.call('TTL', KEYS[1])
if ttl < 0 then redis.call('EXPIRE', KEYS[1], ARGV[1]); ttl = tonumber(ARGV[1]) end
return {c, ttl}
`;

export class RedisResendLimiter implements ResendLimiter {
  constructor(
    private readonly redis: Redis,
    private readonly limit = RESEND_LIMIT,
    private readonly windowSeconds = RESEND_WINDOW_SECONDS,
  ) {}

  async hit(key: string): Promise<LimitResult> {
    const [count, ttl] = (await this.redis.eval(
      HIT,
      1,
      `auth:resend:${key}`,
      this.windowSeconds,
    )) as [number, number];
    return count <= this.limit
      ? { allowed: true }
      : { allowed: false, retryAfterSeconds: Math.max(1, ttl) };
  }
}
