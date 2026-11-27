import type { CacheInvalidator } from '../../application/ports/cache-invalidator.js';
import type { CdnPurger } from '../../application/ports/cdn-purger.js';
import type { Clock } from '../../application/ports/clock.js';
import type { EventPublisher } from '../../application/ports/event-publisher.js';
import type { AppLogger } from '../../application/ports/logger.js';
import type { OutboxRow, OutboxStore } from '../../application/ports/outbox.js';
import { buildPurgePlan, type PurgeMode } from '../cdn/purge-plan.js';

/** Retroceso exponencial con tope de 5 min: 1 s, 2 s, 4 s … (`attempts` = fallos previos). */
export const defaultBackoffMs = (attempts: number) => Math.min(1_000 * 2 ** attempts, 5 * 60_000);

export interface OutboxRelayOptions {
  store: OutboxStore;
  invalidator: CacheInvalidator;
  purger: CdnPurger;
  events: EventPublisher;
  logger: AppLogger;
  clock: Clock;
  publicBaseUrl: string;
  purgeMode: PurgeMode;
  batchSize?: number;
  /** Arriendo de las filas tomadas: si el relé muere, otro las toma al vencer. */
  leaseMs?: number;
  pollMs?: number;
  /** Alerta si la fila pendiente más antigua supera este tiempo. */
  staleAlertMs?: number;
  backoff?: (attempts: number) => number;
}

const RETENTION_MS = 7 * 24 * 3_600_000;
const RETENTION_CHECK_MS = 3_600_000;

/**
 * Relé del outbox (ADR-016): ejecuta la invalidación de caché, la purga del borde y la publicación
 * de eventos de forma al-menos-una-vez. Cada instancia del servicio corre uno; el arriendo evita
 * que dos procesen la misma fila.
 */
export class OutboxRelay {
  private readonly o: Required<
    Pick<OutboxRelayOptions, 'batchSize' | 'leaseMs' | 'pollMs' | 'staleAlertMs' | 'backoff'>
  > &
    OutboxRelayOptions;
  private timer: NodeJS.Timeout | undefined;
  private retentionTimer: NodeJS.Timeout | undefined;
  private inflight: Promise<unknown> = Promise.resolve();
  private running = false;

  constructor(options: OutboxRelayOptions) {
    this.o = {
      batchSize: 50,
      leaseMs: 30_000,
      pollMs: 2_000,
      staleAlertMs: 60_000,
      backoff: defaultBackoffMs,
      ...options,
    };
  }

  /** Procesa un lote. Devuelve cuántas filas salieron bien y cuántas fallaron. */
  async runOnce(): Promise<{ processed: number; failed: number }> {
    const { store, clock, logger } = this.o;
    const rows = await store.claim(this.o.batchSize, this.o.leaseMs, clock.now());
    let processed = 0;
    let failed = 0;
    for (const row of rows) {
      try {
        await this.dispatch(row);
        await store.markProcessed(row.id, clock.now());
        processed++;
      } catch (err) {
        failed++;
        const message = err instanceof Error ? err.message : String(err);
        const retryAt = new Date(clock.now().getTime() + this.o.backoff(row.attempts));
        await store.markFailed(row.id, message, retryAt);
        logger.warn(
          { outboxId: row.id, kind: row.kind, attempts: row.attempts + 1, err: message },
          'outbox: fallo, se reintentará',
        );
      }
    }
    const age = await store.oldestPendingAgeMs(clock.now());
    if (age !== null && age > this.o.staleAlertMs) {
      logger.error({ ageMs: age }, 'outbox atrasado: hay filas pendientes con más de 60 s');
    }
    return { processed, failed };
  }

  /** Elimina las filas procesadas hace más de 7 días. */
  async purgeProcessed(): Promise<number> {
    const before = new Date(this.o.clock.now().getTime() - RETENTION_MS);
    return this.o.store.deleteProcessedBefore(before);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.timer = setInterval(() => this.kick(), this.o.pollMs);
    this.timer.unref();
    this.retentionTimer = setInterval(() => {
      this.o.store
        .deleteProcessedBefore(new Date(this.o.clock.now().getTime() - RETENTION_MS))
        .catch((err) =>
          this.o.logger.warn({ err: String(err) }, 'outbox: no se pudo purgar lo procesado'),
        );
    }, RETENTION_CHECK_MS);
    this.retentionTimer.unref();
  }

  /** Adelanta una ejecución (p. ej. justo después de un commit). */
  kick(): void {
    if (!this.running) return;
    this.inflight = this.inflight
      .then(() => (this.running ? this.runOnce() : undefined))
      .catch((err) => this.o.logger.error({ err: String(err) }, 'outbox: error del relé'));
  }

  async stop(): Promise<void> {
    this.running = false;
    clearInterval(this.timer);
    clearInterval(this.retentionTimer);
    await this.inflight;
  }

  private async dispatch(row: OutboxRow): Promise<void> {
    if (row.kind === 'event') {
      await this.o.events.publish(row.payload);
      return;
    }
    const payload = row.payload;
    await this.o.invalidator.bump(payload);
    const plan = buildPurgePlan({
      mode: this.o.purgeMode,
      publicBaseUrl: this.o.publicBaseUrl,
      payload,
    });
    for (const urls of plan.urlBatches) await this.o.purger.purge({ urls, tags: [] });
    if (plan.tags.length > 0) await this.o.purger.purge({ urls: [], tags: plan.tags });
  }
}
