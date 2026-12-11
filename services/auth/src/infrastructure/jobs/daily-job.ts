import type { Redis } from '@eis/shared';

const LOCK_SECONDS = 23 * 3600;
const CHECK_EVERY_MS = 3600_000;

interface JobLogger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}

/**
 * Ejecuta `fn` si esta réplica toma el candado del día (`SET NX EX`). El servicio es sin estado: con varias réplicas,
 * solo una corre el trabajo. Un fallo se registra y no tumba el servicio. Devuelve si le tocó ejecutar.
 */
export async function runDailyOnce(
  redis: Redis,
  name: string,
  fn: () => Promise<unknown>,
  logger: JobLogger,
): Promise<boolean> {
  const got = await redis.set(`auth:job:${name}`, '1', 'EX', LOCK_SECONDS, 'NX');
  if (got !== 'OK') return false;
  try {
    const result = await fn();
    logger.info({ job: name, result }, 'trabajo diario ejecutado');
  } catch (err) {
    logger.warn(
      { job: name, error: err instanceof Error ? err.message : 'error' },
      'trabajo diario fallido',
    );
  }
  return true;
}

/** Revisa cada hora; el candado de 23 h hace que corra una vez al día. Devuelve la función para detenerlo. */
export function scheduleDaily(
  redis: Redis,
  name: string,
  fn: () => Promise<unknown>,
  logger: JobLogger,
): () => void {
  const tick = () => void runDailyOnce(redis, name, fn, logger).catch(() => undefined);
  const first = setTimeout(tick, 30_000);
  const timer = setInterval(tick, CHECK_EVERY_MS);
  timer.unref();
  first.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
