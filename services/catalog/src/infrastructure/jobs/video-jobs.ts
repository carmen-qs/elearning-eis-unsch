import {
  cleanupVideos,
  validateNextVideo,
  type VideoJobDeps,
} from '../../application/use-cases/video/jobs.js';

export interface VideoJobsOptions {
  /** Cada cuánto se buscan videos por validar (además del aviso al completar una subida). */
  validateEveryMs?: number;
  /** Vencimientos, borrado de objetos y purga del historial. */
  cleanupEveryMs?: number;
}

/**
 * Corre los trabajos de video en cada instancia del catálogo. Sin estado propio: el *lease* en la base reparte el
 * trabajo, así que da igual cuántas instancias haya.
 */
export class VideoJobs {
  private readonly validateEveryMs: number;
  private readonly cleanupEveryMs: number;
  private timers: NodeJS.Timeout[] = [];
  private validating: Promise<void> = Promise.resolve();
  private cleaning: Promise<void> = Promise.resolve();
  private running = false;

  constructor(
    private readonly deps: VideoJobDeps,
    o: VideoJobsOptions = {},
  ) {
    this.validateEveryMs = o.validateEveryMs ?? 10_000;
    this.cleanupEveryMs = o.cleanupEveryMs ?? 60_000;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    const v = setInterval(() => this.kickValidation(), this.validateEveryMs);
    const c = setInterval(() => this.kickCleanup(), this.cleanupEveryMs);
    v.unref();
    c.unref();
    this.timers = [v, c];
  }

  /** Valida todos los videos pendientes, uno tras otro. */
  kickValidation(): void {
    if (!this.running) return;
    this.validating = this.validating.then(() => this.drainValidation());
  }

  kickCleanup(): void {
    if (!this.running) return;
    this.cleaning = this.cleaning.then(async () => {
      try {
        const r = await cleanupVideos(this.deps);
        if (r.expired + r.deleted + r.failed + r.purged > 0) {
          this.deps.logger.info(r, 'video: limpieza');
        }
      } catch (err) {
        this.deps.logger.warn(
          { err: err instanceof Error ? err.message : String(err) },
          'video: limpieza falló',
        );
      }
    });
  }

  /** Pruebas: ejecuta los trabajos hasta que no quede nada por validar. */
  async runOnce(): Promise<void> {
    await this.drainValidation();
    await cleanupVideos(this.deps);
  }

  private async drainValidation(): Promise<void> {
    for (let i = 0; i < 50 && this.running !== undefined; i++) {
      try {
        if ((await validateNextVideo(this.deps)) === 'none') return;
      } catch (err) {
        this.deps.logger.warn(
          { err: err instanceof Error ? err.message : String(err) },
          'video: validación falló, se reintentará',
        );
        return;
      }
    }
  }

  async stop(): Promise<void> {
    this.running = false;
    for (const t of this.timers) clearInterval(t);
    await Promise.all([this.validating, this.cleaning]);
  }
}
