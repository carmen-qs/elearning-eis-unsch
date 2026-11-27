/** Caché del origen (Redis): valores versionados y candado de single-flight (ADR-015). */
export interface CatalogCache {
  /** Versión actual de un ámbito (0 si nunca se invalidó). */
  version(versionKey: string): Promise<number>;
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  /** `SET NX PX`: devuelve un token si obtuvo el candado, o `null` si ya lo tiene otro. */
  acquireLock(key: string, ttlMs: number): Promise<string | null>;
  /** Suelta el candado solo si el token coincide. */
  releaseLock(key: string, token: string): Promise<void>;
}
