import { Prisma } from '../prisma/generated/client.js';
import type { TxHandle } from '../../application/ports/audit-log.js';
import type { OutboxEntry, OutboxRow, OutboxStore } from '../../application/ports/outbox.js';
import type { CatalogPrismaClient, Clients } from '../prisma/client.js';

/** Outbox sobre PostgreSQL (ADR-016). Siempre usa el primario. */
export class PrismaOutbox implements OutboxStore {
  constructor(private readonly db: Clients<CatalogPrismaClient>) {}

  async add(entries: OutboxEntry[], tx?: TxHandle): Promise<void> {
    if (entries.length === 0) return;
    const client = (tx as Prisma.TransactionClient | undefined) ?? this.db.write;
    await client.outbox.createMany({
      data: entries.map((e) => ({
        kind: e.kind,
        payload: e.payload as unknown as Prisma.InputJsonValue,
      })),
    });
  }

  /**
   * Una sola sentencia: toma las filas vencidas con `FOR UPDATE SKIP LOCKED` (otro relé no espera ni
   * las duplica) y las arrienda moviendo `available_at`; si el relé muere, el arriendo vence.
   */
  async claim(limit: number, leaseMs: number, now: Date): Promise<OutboxRow[]> {
    const rows = await this.db.write.$queryRaw<
      Array<{ id: bigint; kind: string; payload: unknown; attempts: number; created_at: Date }>
    >`
      UPDATE catalog.outbox o
         SET available_at = ${now}::timestamptz + make_interval(secs => ${leaseMs / 1000}::double precision)
       WHERE o.id IN (
         SELECT id FROM catalog.outbox
          WHERE processed_at IS NULL AND available_at <= ${now}::timestamptz
          ORDER BY id
          LIMIT ${limit}
          FOR UPDATE SKIP LOCKED)
      RETURNING o.id, o.kind, o.payload, o.attempts, o.created_at`;
    return rows
      .map(
        (r) =>
          ({
            id: Number(r.id),
            kind: r.kind,
            payload: r.payload,
            attempts: r.attempts,
            createdAt: r.created_at,
          }) as OutboxRow,
      )
      .sort((a, b) => a.id - b.id);
  }

  async markProcessed(id: number, now: Date): Promise<void> {
    await this.db.write.outbox.update({ where: { id: BigInt(id) }, data: { processedAt: now } });
  }

  async markFailed(id: number, error: string, retryAt: Date): Promise<void> {
    await this.db.write.outbox.update({
      where: { id: BigInt(id) },
      data: { attempts: { increment: 1 }, lastError: error.slice(0, 1000), availableAt: retryAt },
    });
  }

  async oldestPendingAgeMs(now: Date): Promise<number | null> {
    const r = await this.db.write.outbox.aggregate({
      where: { processedAt: null },
      _min: { createdAt: true },
    });
    const oldest = r._min.createdAt;
    return oldest ? now.getTime() - oldest.getTime() : null;
  }

  async deleteProcessedBefore(before: Date): Promise<number> {
    const r = await this.db.write.outbox.deleteMany({ where: { processedAt: { lt: before } } });
    return r.count;
  }
}
