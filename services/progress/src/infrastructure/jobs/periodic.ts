import type { AppLogger } from '../../application/ports/index.js';

/** Trabajo periódico sin solapamiento. Cada instancia corre uno; los casos de uso son idempotentes. */
export class PeriodicJob {
  private timer: NodeJS.Timeout | undefined;
  private running = false;
  private inflight: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly name: string,
    private readonly everyMs: number,
    private readonly run: () => Promise<unknown>,
    private readonly logger: AppLogger,
  ) {}

  start() {
    this.timer = setInterval(() => {
      if (this.running) return;
      this.running = true;
      this.inflight = this.run()
        .catch((err) =>
          this.logger.error({ job: this.name, err: String(err) }, 'trabajo periódico falló'),
        )
        .finally(() => {
          this.running = false;
        });
    }, this.everyMs);
    this.timer.unref();
  }

  async stop() {
    clearInterval(this.timer);
    await this.inflight;
  }
}
