import { jitteredTtlSeconds } from '../../domain/cache-ttl.js';
import type { CatalogCache } from '../ports/catalog-cache.js';
import type { AppLogger } from '../ports/logger.js';

export interface ReadThroughOptions {
  cache: CatalogCache;
  logger: Pick<AppLogger, 'warn'>;
  /** TTL base en segundos (≤ 300). Se aplica jitter hacia abajo. */
  ttlSeconds: number;
  negativeTtlSeconds?: number;
  random?: () => number;
  /** Reloj en ms para el interruptor de Redis. */
  now?: () => number;
  /** Tiempo máximo de cada operación contra Redis antes de degradar a la base de datos. */
  opTimeoutMs?: number;
  /** Tiempo que se evita Redis tras un fallo. */
  breakerMs?: number;
  lockTtlMs?: number;
  /** Espera máxima a que otro llene la caché antes de cargar por cuenta propia. */
  waitMs?: number;
  pollMs?: number;
}

export interface ReadSpec<T> {
  /** Clave del contador de versión del ámbito (se incrementa para invalidar). */
  versionKey: string;
  key: (version: number) => string;
  load: () => Promise<T>;
}

export interface ReadResult<T> {
  value: T;
  /** `true` si la respuesta salió de la caché sin consultar la base de datos. */
  hit: boolean;
}

/** Envuelve los errores del cargador para no confundirlos con fallos de Redis. */
class LoaderFailure extends Error {
  constructor(readonly original: unknown) {
    super('falló la carga');
  }
}

type Parsed<T> = { ok: true; value: T } | { ok: false };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Lectura con caché (cache-aside) de un valor versionado, con single-flight contra la estampida
 * (ADR-015, research R-01/R-02):
 *
 * 1. Lee la versión y el valor. Acierto → devuelve.
 * 2. Fallo → intenta `SET NX` del candado. Quien lo obtiene comprueba otra vez, carga, guarda y
 *    suelta. Los demás sondean la caché hasta `waitMs` y, si nadie la llena, cargan **una vez por
 *    instancia** (coalescencia en proceso).
 * 3. Si Redis falla o no responde, **falla abierta**: carga de la base de datos (también
 *    coalescida) y evita Redis durante `breakerMs`.
 */
export class ReadThroughCache {
  private readonly o: Required<Omit<ReadThroughOptions, 'cache' | 'logger'>> &
    Pick<ReadThroughOptions, 'cache' | 'logger'>;
  private downUntil = 0;
  private readonly inflight = new Map<string, Promise<unknown>>();

  constructor(options: ReadThroughOptions) {
    this.o = {
      negativeTtlSeconds: 15,
      random: Math.random,
      now: Date.now,
      opTimeoutMs: 250,
      breakerMs: 5_000,
      lockTtlMs: 5_000,
      waitMs: 2_000,
      pollMs: 25,
      ...options,
    };
  }

  async read<T>(spec: ReadSpec<T>): Promise<ReadResult<T>> {
    if (this.o.now() >= this.downUntil) {
      try {
        return await this.readViaCache(spec);
      } catch (err) {
        if (err instanceof LoaderFailure) throw err.original;
        this.downUntil = this.o.now() + this.o.breakerMs;
        this.o.logger.warn(
          { err: err instanceof Error ? err.message : String(err) },
          'caché no disponible: se lee de la base de datos',
        );
      }
    }
    return {
      value: await this.coalesced(`degraded:${spec.versionKey}:${spec.key(0)}`, spec.load),
      hit: false,
    };
  }

  private async readViaCache<T>(spec: ReadSpec<T>): Promise<ReadResult<T>> {
    const { cache } = this.o;
    const version = await this.op(cache.version(spec.versionKey));
    const key = spec.key(version);

    const cached = this.parse<T>(await this.op(cache.get(key)));
    if (cached.ok) return { value: cached.value, hit: true };

    const load = async () => {
      try {
        return await spec.load();
      } catch (err) {
        throw new LoaderFailure(err);
      }
    };

    const token = await this.op(cache.acquireLock(key, this.o.lockTtlMs));
    if (token !== null) {
      try {
        // Otro pudo llenarla entre nuestro `get` y el candado: no recargar.
        const again = this.parse<T>(await this.op(cache.get(key)));
        if (again.ok) return { value: again.value, hit: true };
        const value = await load();
        await this.store(key, value);
        return { value, hit: false };
      } finally {
        await this.op(cache.releaseLock(key, token)).catch(() => undefined);
      }
    }

    // Otro tiene el candado: esperar a que la llene.
    const deadline = Date.now() + this.o.waitMs;
    while (Date.now() < deadline) {
      await sleep(this.o.pollMs);
      const waited = this.parse<T>(await this.op(cache.get(key)));
      if (waited.ok) return { value: waited.value, hit: true };
    }
    const value = await this.coalesced(key, load);
    await this.store(key, value);
    return { value, hit: false };
  }

  private parse<T>(raw: string | null): Parsed<T> {
    if (raw === null) return { ok: false };
    try {
      return { ok: true, value: JSON.parse(raw) as T };
    } catch {
      return { ok: false };
    }
  }

  /** Guardar es de mejor esfuerzo: si falla, igual se devuelve el valor. */
  private async store(key: string, value: unknown): Promise<void> {
    const ttl =
      value === null
        ? this.o.negativeTtlSeconds
        : jitteredTtlSeconds(this.o.ttlSeconds, this.o.random);
    try {
      await this.op(this.o.cache.set(key, JSON.stringify(value), ttl));
    } catch (err) {
      this.o.logger.warn(
        { err: err instanceof Error ? err.message : String(err) },
        'caché: no se pudo guardar',
      );
    }
  }

  private coalesced<T>(key: string, load: () => Promise<T>): Promise<T> {
    const existing = this.inflight.get(key);
    if (existing) return existing as Promise<T>;
    const p = load().finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }

  private op<R>(p: Promise<R>): Promise<R> {
    let timer: NodeJS.Timeout;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error('Redis no respondió a tiempo')),
        this.o.opTimeoutMs,
      );
    });
    return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
  }
}
