import type {
  AppLogger,
  Clock,
  EventPublisher,
  OutboxStore,
} from '../../application/ports/index.js';

export const defaultBackoffMs = (attempts: number) => Math.min(1_000 * 2 ** attempts, 5 * 60_000);

export interface OutboxRelayOptions {
  store: OutboxStore;
  events: EventPublisher;
  logger: AppLogger;
  clock: Clock;
  batchSize?: number;
  leaseMs?: number;
  pollMs?: number;
  staleAlertMs?: number;
  backoff?: (attempts: number) => number;
}

const RETENTION_MS = 7 * 24 * 3_600_000;

/** Relé del outbox (ADR-016): publica eventos al-menos-una-vez; varias instancias sin duplicar filas. */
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

  async runOnce(): Promise<{ processed: number; failed: number }> {
    const { store, clock, logger } = this.o;
    const rows = await store.claim(this.o.batchSize, this.o.leaseMs, clock.now());
    let processed = 0;
    let failed = 0;
    for (const row of rows) {
      try {
        await this.o.events.publish(row.payload);
        await store.markProcessed(row.id, clock.now());
        processed++;
      } catch (err) {
        failed++;
        const message = err instanceof Error ? err.message : String(err);
        await store.markFailed(
          row.id,
          message,
          new Date(clock.now().getTime() + this.o.backoff(row.attempts)),
        );
        logger.warn(
          { outboxId: row.id, attempts: row.attempts + 1, err: message },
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
    }, 3_600_000);
    this.retentionTimer.unref();
  }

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
}
