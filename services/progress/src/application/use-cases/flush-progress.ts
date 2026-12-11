import { meetsMinimum, progressPct } from '../../domain/progress.js';
import type {
  AppLogger,
  Clock,
  DirtyEntry,
  HeartbeatStore,
  OutlineSource,
  UnitOfWork,
} from '../ports/index.js';

export interface FlushDeps {
  uow: UnitOfWork;
  heartbeats: HeartbeatStore;
  outlines: OutlineSource;
  clock: Clock;
  logger: AppLogger;
  kick?: () => void;
  batchSize?: number;
}

/**
 * Volcado periódico (ADR-018): vuelca los latidos sucios con un UPSERT por lote, registra los
 * eventos de progreso y emite `course.completed` una sola vez (fila única + outbox en la misma
 * transacción). Solo confirma en Redis lo que no cambió mientras se volcaba.
 */
export class FlushProgressUseCase {
  constructor(private readonly d: FlushDeps) {}

  async execute(): Promise<{ flushed: number; completions: number }> {
    const { heartbeats, uow, clock } = this.d;
    const entries = await heartbeats.claimDirty(this.d.batchSize ?? 500);
    if (entries.length === 0) return { flushed: 0, completions: 0 };
    const now = clock.now();

    // Temarios fuera de la transacción (HTTP): solo los de los cursos afectados.
    const courseIds = [...new Set(entries.map((e) => e.courseId))];
    const outlines = new Map<string, Awaited<ReturnType<OutlineSource['get']>>>();
    for (const id of courseIds) {
      try {
        // Spec 017 (FR-041): un curso retirado sigue sumando para quienes lo compraron (los latidos ya pasaron el acceso).
        const outline =
          (await this.d.outlines.get(id)) ??
          (await this.d.outlines
            .get(id, { review: true })
            .then((o) => (o && (o.status === 'draft' || o.status === 'coming_soon') ? o : null)));
        outlines.set(id, outline);
      } catch (err) {
        this.d.logger.warn(
          { courseId: id, err: String(err) },
          'volcado: sin temario, no se evalúa la finalización',
        );
        outlines.set(id, null);
      }
    }

    const completions = await uow.run(async (tx) => {
      await tx.upsertProgress(entries, now);
      await tx.appendEvents(entries, now);
      let n = 0;
      const pairs = new Map<string, DirtyEntry>();
      for (const e of entries) pairs.set(`${e.userId}|${e.courseId}`, e);
      for (const e of pairs.values()) {
        const outline = outlines.get(e.courseId);
        if (!outline || outline.lessons.length === 0) continue;
        const done = await tx.completedCount(
          e.userId,
          e.courseId,
          outline.lessons.map((l) => l.id),
        );
        const pct = progressPct(done, outline.lessons.length);
        if (!meetsMinimum(pct, outline.minProgressPct)) continue;
        if (await tx.markCourseCompleted(e.userId, e.courseId, now)) {
          await tx.outbox.add([
            {
              type: 'course.completed',
              occurredAt: now.toISOString(),
              requestId: 'progress-flush',
              payload: {
                userId: e.userId,
                courseId: e.courseId,
                completedAt: now.toISOString(),
                progressPct: pct,
              },
            },
          ]);
          n++;
        }
      }
      return n;
    });
    await heartbeats.ack(entries);
    if (completions > 0) this.d.kick?.();
    return { flushed: entries.length, completions };
  }
}
