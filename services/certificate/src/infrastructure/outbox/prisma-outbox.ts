import type { DomainEvent, OutboxRow, OutboxStore } from '../../application/ports/index.js';
import type { CertificatePrismaClient } from '../prisma/client.js';

/** Outbox sobre PostgreSQL (ADR-016): arriendo de filas con `SKIP LOCKED`. */
export class PrismaOutbox implements OutboxStore {
  constructor(private readonly db: CertificatePrismaClient) {}

  async claim(limit: number, leaseMs: number, now: Date): Promise<OutboxRow[]> {
    const rows = await this.db.$queryRaw<
      Array<{ id: bigint; payload: unknown; attempts: number; created_at: Date }>
    >`
      UPDATE certificate.outbox o
         SET available_at = ${now}::timestamptz + make_interval(secs => ${leaseMs / 1000}::double precision)
       WHERE o.id IN (
         SELECT id FROM certificate.outbox
          WHERE processed_at IS NULL AND available_at <= ${now}::timestamptz
          ORDER BY id LIMIT ${limit} FOR UPDATE SKIP LOCKED)
      RETURNING o.id, o.payload, o.attempts, o.created_at`;
    return rows
      .map((r) => ({
        id: Number(r.id),
        payload: r.payload as DomainEvent,
        attempts: r.attempts,
        createdAt: r.created_at,
      }))
      .sort((a, b) => a.id - b.id);
  }

  async markProcessed(id: number, now: Date) {
    await this.db.outbox.updateMany({ where: { id: BigInt(id) }, data: { processedAt: now } });
  }

  async markFailed(id: number, error: string, retryAt: Date) {
    await this.db.outbox.updateMany({
      where: { id: BigInt(id) },
      data: { attempts: { increment: 1 }, lastError: error.slice(0, 1000), availableAt: retryAt },
    });
  }

  async oldestPendingAgeMs(now: Date) {
    const r = await this.db.outbox.aggregate({
      where: { processedAt: null },
      _min: { createdAt: true },
    });
    const oldest = r._min.createdAt;
    return oldest ? now.getTime() - oldest.getTime() : null;
  }

  async deleteProcessedBefore(before: Date) {
    const r = await this.db.outbox.deleteMany({ where: { processedAt: { lt: before } } });
    return r.count;
  }
}
