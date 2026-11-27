import { DomainError } from '../../domain/errors.js';

/**
 * Cola de concurrencia acotada (research R-15): ejecuta hasta `maxConcurrency` tareas y encola
 * hasta `maxQueue`; si está llena rechaza con SERVICE_BUSY sin ejecutar la tarea.
 */
export class BoundedQueue {
  private active = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(
    private readonly maxConcurrency: number,
    private readonly maxQueue: number,
    private readonly retryAfterSeconds = 2,
  ) {}

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= this.maxConcurrency) {
      if (this.waiting.length >= this.maxQueue) {
        throw new DomainError(
          'SERVICE_BUSY',
          'El servicio está saturado. Intenta de nuevo en unos segundos.',
          {
            retryAfterSeconds: this.retryAfterSeconds,
          },
        );
      }
      // El cupo se traspasa al que espera; `active` no cambia.
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    } else {
      this.active++;
    }
    try {
      return await task();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.active--;
    }
  }
}
