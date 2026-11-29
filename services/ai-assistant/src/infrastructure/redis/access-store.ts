import type { Redis } from '@eis/shared';
import type { AccessStore } from '../../application/ports/index.js';
import { hasAccess } from '../../domain/access.js';

export const accessKey = (userId: string, courseId: string) => `ai:acc:${userId}:${courseId}`;
const POSITIVE_TTL = 60;
/** Corto: una compra recién confirmada debe verse pronto aunque el evento aún no haya llegado. */
const NEGATIVE_TTL = 15;

/**
 * Acceso con caché en Redis sobre la proyección de PostgreSQL. El valor guardado es el vencimiento
 * (`0` = sin vencimiento, `-` = sin inscripción): como se compara con la hora actual en cada lectura,
 * el cierre del acceso gratuito es inmediato aunque la copia siga viva.
 */
export class CachedAccessStore implements AccessStore {
  constructor(
    private readonly redis: Redis,
    private readonly reader: {
      enrollmentExpiry(u: string, c: string): Promise<{ exists: boolean; expiresAt: Date | null }>;
    },
  ) {}

  async has(userId: string, courseId: string, now: Date): Promise<boolean> {
    const key = accessKey(userId, courseId);
    const cached = await this.redis.get(key);
    if (cached !== null) return this.evaluate(cached, now);
    const e = await this.reader.enrollmentExpiry(userId, courseId);
    const value = !e.exists ? '-' : e.expiresAt ? String(e.expiresAt.getTime()) : '0';
    await this.redis
      .set(key, value, 'EX', value === '-' ? NEGATIVE_TTL : POSITIVE_TTL)
      .catch(() => undefined);
    return this.evaluate(value, now);
  }

  private evaluate(value: string, now: Date) {
    if (value === '-') return false;
    return hasAccess(value === '0' ? null : new Date(Number(value)), now);
  }
}
