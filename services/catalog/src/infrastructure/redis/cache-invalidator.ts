import type { Redis } from '@eis/shared';
import type { CacheBump, CacheInvalidator } from '../../application/ports/cache-invalidator.js';

export const LIST_VERSION_KEY = 'courses:list:ver';
export const CATEGORIES_VERSION_KEY = 'catalog:categories:ver';
export const courseVersionKey = (slug: string) => `course:${slug}:ver`;

/** Invalidar es incrementar la versión: las claves viejas quedan huérfanas y caducan (ADR-015). */
export class RedisCacheInvalidator implements CacheInvalidator {
  constructor(private readonly redis: Redis) {}

  async bump(b: CacheBump): Promise<void> {
    const keys = [
      ...(b.list ? [LIST_VERSION_KEY] : []),
      ...(b.categories ? [CATEGORIES_VERSION_KEY] : []),
      ...(b.slugs ?? []).map(courseVersionKey),
    ];
    if (keys.length === 0) return;
    const pipeline = this.redis.pipeline();
    for (const k of keys) pipeline.incr(k);
    const results = (await pipeline.exec()) ?? [];
    const failed = results.find(([err]) => err);
    if (failed?.[0]) throw failed[0];
  }
}
