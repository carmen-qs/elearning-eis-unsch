import type { Redis } from '@eis/shared';
import type {
  LoginThrottle,
  ThrottleKey,
  ThrottleStatus,
} from '../../application/ports/login-throttle.js';
import {
  LOGIN_FAIL_LIMIT,
  LOGIN_FAIL_WINDOW_SECONDS,
  LOGIN_LOCK_SECONDS,
} from '../../domain/login-throttle.js';

// Cuenta un fallo en la clave de cada ámbito (IP y cuenta) y, al llegar al límite, crea el bloqueo.
// Todo en un solo paso para que los fallos concurrentes no se pierdan.
// KEYS: fail:ip, fail:acct, lock:ip, lock:acct · ARGV: límite, ventana, bloqueo
const RECORD_FAILURE = `
for i = 1, 2 do
  local c = redis.call('INCR', KEYS[i])
  if c == 1 then redis.call('EXPIRE', KEYS[i], ARGV[2]) end
  if redis.call('TTL', KEYS[i]) < 0 then redis.call('EXPIRE', KEYS[i], ARGV[2]) end
  if c >= tonumber(ARGV[1]) then redis.call('SET', KEYS[i + 2], '1', 'EX', ARGV[3]) end
end
return {redis.call('TTL', KEYS[3]), redis.call('TTL', KEYS[4])}
`;

const keys = ({ ip, accountKey }: ThrottleKey) => ({
  failIp: `auth:fail:ip:${ip}`,
  failAcct: `auth:fail:acct:${accountKey}`,
  lockIp: `auth:lock:ip:${ip}`,
  lockAcct: `auth:lock:acct:${accountKey}`,
});

const toStatus = (ttls: number[]): ThrottleStatus => {
  const wait = Math.max(0, ...ttls);
  return wait > 0 ? { blocked: true, retryAfterSeconds: wait } : { blocked: false };
};

/** FR-013: 5 fallos en 60 s bloquean 900 s por IP y por cuenta (contracts/redis-and-events.md). */
export class RedisLoginThrottle implements LoginThrottle {
  constructor(
    private readonly redis: Redis,
    private readonly limit = LOGIN_FAIL_LIMIT,
    private readonly windowSeconds = LOGIN_FAIL_WINDOW_SECONDS,
    private readonly lockSeconds = LOGIN_LOCK_SECONDS,
  ) {}

  async check(key: ThrottleKey) {
    const k = keys(key);
    const res = await this.redis.pipeline().ttl(k.lockIp).ttl(k.lockAcct).exec();
    return toStatus((res ?? []).map(([, v]) => Number(v)));
  }

  async recordFailure(key: ThrottleKey) {
    const k = keys(key);
    const ttls = (await this.redis.eval(
      RECORD_FAILURE,
      4,
      k.failIp,
      k.failAcct,
      k.lockIp,
      k.lockAcct,
      this.limit,
      this.windowSeconds,
      this.lockSeconds,
    )) as number[];
    return toStatus(ttls);
  }

  async recordSuccess(key: ThrottleKey) {
    await this.redis.del(keys(key).failAcct);
  }
}
