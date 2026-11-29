import type { Prisma } from './generated/client.js';
import type { AuditEntry, AuditLog, TxHandle } from '../../application/ports/audit-log.js';
import type { CatalogPrismaClient, Clients } from './client.js';

const json = (v: unknown): Prisma.InputJsonValue | undefined =>
  v === undefined ? undefined : (JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue);

/** FR-030: auditoría de cambios sensibles. Solo inserciones; en la misma transacción si se pasa `tx`. */
export class PrismaAuditLog implements AuditLog {
  constructor(private readonly db: Clients<CatalogPrismaClient>) {}

  async record(e: AuditEntry, tx?: TxHandle): Promise<void> {
    const client = (tx as Prisma.TransactionClient | undefined) ?? this.db.write;
    const before = json(e.before);
    const after = json(e.after);
    await client.auditLog.create({
      data: {
        courseId: e.courseId ?? null,
        actorId: e.actorId,
        action: e.action,
        ...(before !== undefined ? { before } : {}),
        ...(after !== undefined ? { after } : {}),
        requestId: e.requestId.slice(0, 64),
      },
    });
  }
}
