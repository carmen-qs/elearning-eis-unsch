import type { AppLogger } from '../../application/ports/logger.js';
import type { Clients } from './client.js';

export interface ReadExecutorOptions {
  logger: Pick<AppLogger, 'warn'>;
  /** Tiempo máximo de espera a la réplica antes de usar el primario. */
  timeoutMs?: number;
  /** Tiempo que el interruptor mantiene la réplica "caída". */
  breakerMs?: number;
  now?: () => number;
}

const CONNECTION_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EHOSTUNREACH',
  'EPIPE',
  'P1001',
  'P1002',
  'P1008',
  'P1017',
  '57P01',
  '57P03',
  '08006',
  '08001',
]);

/** Errores de conexión o de tiempo (no de la consulta): los únicos que justifican el respaldo. */
export function isConnectionError(err: unknown): boolean {
  const e = err as { code?: unknown; cause?: unknown; message?: unknown } | null;
  if (!e || typeof e !== 'object') return false;
  if (typeof e.code === 'string' && CONNECTION_CODES.has(e.code)) return true;
  if (e.cause && e.cause !== err && isConnectionError(e.cause)) return true;
  return (
    typeof e.message === 'string' &&
    /ECONNREFUSED|ECONNRESET|timeout|terminating connection|Can't reach database/i.test(e.message)
  );
}

/**
 * Lecturas públicas desde la réplica con respaldo al primario (principio VI, research R-03). Tras un
 * fallo de conexión abre un interruptor: las lecturas siguientes van directo al primario durante
 * `breakerMs` y luego se vuelve a probar la réplica.
 */
export class ReadExecutor<T> {
  private openUntil = 0;
  private readonly timeoutMs: number;
  private readonly breakerMs: number;
  private readonly now: () => number;

  constructor(
    private readonly clients: Clients<T>,
    private readonly opts: ReadExecutorOptions,
  ) {
    this.timeoutMs = opts.timeoutMs ?? 2_000;
    this.breakerMs = opts.breakerMs ?? 10_000;
    this.now = opts.now ?? Date.now;
  }

  async run<R>(fn: (db: T) => Promise<R>): Promise<R> {
    const { write, read } = this.clients;
    if (read === write || this.now() < this.openUntil) return fn(write);
    try {
      return await this.withTimeout(fn(read));
    } catch (err) {
      if (!isConnectionError(err)) throw err;
      this.openUntil = this.now() + this.breakerMs;
      this.opts.logger.warn(
        { err: err instanceof Error ? err.message : String(err) },
        'réplica no disponible: se lee del primario',
      );
      return fn(write);
    }
  }

  private withTimeout<R>(p: Promise<R>): Promise<R> {
    let timer: NodeJS.Timeout;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () =>
          reject(
            Object.assign(new Error('La réplica no respondió a tiempo'), { code: 'ETIMEDOUT' }),
          ),
        this.timeoutMs,
      );
    });
    return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
  }
}
