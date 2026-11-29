/** Qué versiones de caché hay que incrementar (research R-01: invalidar = incrementar la versión). */
export interface CacheBump {
  list?: boolean;
  slugs?: string[];
  categories?: boolean;
}

export interface CacheInvalidator {
  bump(bump: CacheBump): Promise<void>;
}
