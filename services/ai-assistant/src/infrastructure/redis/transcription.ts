import { randomUUID } from 'node:crypto';
import type { Redis } from '@eis/shared';
import type { TranscriptionLock, TranscriptionQuota } from '../../application/ports/index.js';

/** Límites gratuitos de Whisper en Groq (data-model §3.2). */
export const GROQ_LIMITS = { secondsPerHour: 7_200, secondsPerDay: 28_800, requestsPerDay: 2_000 };

const pad = (n: number) => String(n).padStart(2, '0');
const dayKey = (d: Date) =>
  `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;
const hourKey = (d: Date) => `${dayKey(d)}${pad(d.getUTCHours())}`;

/**
 * Reserva atómica (Lua): suma solo si las tres cuentas quedan dentro del límite. Devuelve 0 si reservó, 1 si la hora
 * está llena, 2 si el día lo está.
 */
const RESERVE = `
local h = tonumber(redis.call('GET', KEYS[1]) or '0')
local d = tonumber(redis.call('GET', KEYS[2]) or '0')
local r = tonumber(redis.call('GET', KEYS[3]) or '0')
local s = tonumber(ARGV[1]); local n = tonumber(ARGV[2])
if d + s > tonumber(ARGV[4]) or r + n > tonumber(ARGV[5]) then return 2 end
if h + s > tonumber(ARGV[3]) then return 1 end
redis.call('INCRBY', KEYS[1], s); redis.call('EXPIRE', KEYS[1], 7200)
redis.call('INCRBY', KEYS[2], s); redis.call('EXPIRE', KEYS[2], 93600)
redis.call('INCRBY', KEYS[3], n); redis.call('EXPIRE', KEYS[3], 93600)
return 0`;

export class RedisTranscriptionQuota implements TranscriptionQuota {
  constructor(
    private readonly redis: Redis,
    private readonly limits = GROQ_LIMITS,
  ) {}

  async reserve(i: { seconds: number; requests: number }, now: Date) {
    const r = Number(
      await this.redis.eval(
        RESERVE,
        3,
        `ai:groq:audio:h:${hourKey(now)}`,
        `ai:groq:audio:d:${dayKey(now)}`,
        `ai:groq:req:d:${dayKey(now)}`,
        Math.ceil(i.seconds),
        i.requests,
        this.limits.secondsPerHour,
        this.limits.secondsPerDay,
        this.limits.requestsPerDay,
      ),
    );
    if (r === 0) return { ok: true as const };
    const retryAt = new Date(now);
    if (r === 1) retryAt.setUTCHours(now.getUTCHours() + 1, 0, 0, 0);
    else retryAt.setUTCHours(24, 0, 0, 0);
    return { ok: false as const, retryAt };
  }
}

const LOCK_KEY = 'ai:transcripcion:candado';
const LOCK_TTL_SECONDS = 120;
/** Solo quien tiene el token renueva o suelta el candado. */
const IF_OWNER = (op: string) =>
  `if redis.call('GET', KEYS[1]) == ARGV[1] then return ${op} else return 0 end`;

export class RedisTranscriptionLock implements TranscriptionLock {
  constructor(private readonly redis: Redis) {}

  async acquire() {
    const token = randomUUID();
    const ok = await this.redis.set(LOCK_KEY, token, 'EX', LOCK_TTL_SECONDS, 'NX');
    return ok === 'OK' ? token : null;
  }
  async renew(token: string) {
    const r = await this.redis.eval(
      IF_OWNER(`redis.call('EXPIRE', KEYS[1], ${LOCK_TTL_SECONDS})`),
      1,
      LOCK_KEY,
      token,
    );
    return Number(r) === 1;
  }
  async release(token: string) {
    await this.redis.eval(IF_OWNER(`redis.call('DEL', KEYS[1])`), 1, LOCK_KEY, token);
  }
}
