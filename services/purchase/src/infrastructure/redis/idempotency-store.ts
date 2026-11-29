import type { Redis } from '@eis/shared';
import type {
  IdempotencyRecord,
  IdempotencyStore,
  StoredResponse,
} from '../../application/ports/index.js';

const DAY_SECONDS = 24 * 3600;
/** Mientras se procesa: si el proceso muere, la reserva caduca pronto (la base evita el segundo cobro). */
const PROCESSING_SECONDS = 60;

export const idemKey = (userId: string, key: string) => `purchase:idem:{${userId}}:${key}`;

export class RedisIdempotencyStore implements IdempotencyStore {
  constructor(private readonly redis: Redis) {}

  async reserve(userId: string, key: string, fingerprint: string) {
    const k = idemKey(userId, key);
    const rec: IdempotencyRecord = { state: 'processing', fingerprint };
    const ok = await this.redis.set(k, JSON.stringify(rec), 'EX', PROCESSING_SECONDS, 'NX');
    if (ok === 'OK') return { kind: 'acquired' as const };
    const raw = await this.redis.get(k);
    if (raw === null) {
      // Caducó entre el SET y el GET: se vuelve a intentar una vez.
      const again = await this.redis.set(k, JSON.stringify(rec), 'EX', PROCESSING_SECONDS, 'NX');
      if (again === 'OK') return { kind: 'acquired' as const };
      throw new Error('idempotencia: carrera de reserva');
    }
    return { kind: 'existing' as const, record: JSON.parse(raw) as IdempotencyRecord };
  }

  async complete(userId: string, key: string, fingerprint: string, response: StoredResponse) {
    const rec: IdempotencyRecord = { state: 'completed', fingerprint, response };
    await this.redis.set(idemKey(userId, key), JSON.stringify(rec), 'EX', DAY_SECONDS);
  }

  async release(userId: string, key: string) {
    await this.redis.del(idemKey(userId, key));
  }
}
