import type { AppLogger } from '../../application/ports/index.js';
import type {
  TranscribeLessonUseCase,
  TranscribeOutcome,
} from '../../application/use-cases/transcribe-lesson.js';

/**
 * Revisa la cola de subtítulos cada `intervalMs` (y al recibir un evento). Mientras haya trabajo listo sigue sin
 * esperar; el candado de Redis garantiza una transcripción a la vez entre todas las instancias.
 */
export class TranscriptionWorker {
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> | null = null;
  private stopped = true;

  constructor(
    private readonly uc: TranscribeLessonUseCase,
    private readonly logger: AppLogger,
    private readonly intervalMs = 15_000,
  ) {}

  start(): void {
    this.stopped = false;
    this.timer = setInterval(() => this.kick(), this.intervalMs);
    this.timer.unref?.();
    this.kick();
  }

  kick(): void {
    if (this.stopped || this.running) return;
    this.running = this.drain()
      .then(() => undefined)
      .catch((err: unknown) =>
        this.logger.warn({ err: String(err) }, 'trabajador de subtítulos: error'),
      )
      .finally(() => {
        this.running = null;
      });
  }

  /** Procesa hasta quedarse sin trabajo vencido (o con el candado tomado por otra instancia). */
  async drain(): Promise<TranscribeOutcome[]> {
    const seen: TranscribeOutcome[] = [];
    for (let i = 0; i < 20 && !this.stopped; i++) {
      const r = await this.uc.runOnce();
      seen.push(r);
      if (r === 'idle' || r === 'busy') break;
    }
    return seen;
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    await this.running;
  }
}
