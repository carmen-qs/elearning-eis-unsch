import type { Clock, MetricsReader } from '../ports/index.js';

/** RF-21: inscripciones e ingresos agregados para la Dirección (sin datos personales). */
export class GetMetricsUseCase {
  constructor(private readonly d: { metrics: MetricsReader; clock: Clock }) {}
  execute() {
    return this.d.metrics.summary(this.d.clock.now());
  }
}
