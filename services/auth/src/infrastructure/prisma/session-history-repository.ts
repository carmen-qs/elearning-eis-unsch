import type {
  Page,
  SessionEndReason,
  SessionHistoryRecord,
  SessionHistoryRepository,
} from '../../application/ports/session-history-repository.js';
import type { AuthPrismaClient, Clients } from './client.js';

type Row = Awaited<ReturnType<AuthPrismaClient['session']['findFirstOrThrow']>>;

const toRecord = (r: Row): SessionHistoryRecord => ({
  id: r.id,
  userId: r.userId,
  device: r.device,
  ip: r.ip,
  country: r.country,
  createdAt: r.createdAt,
  endedAt: r.endedAt,
  endReason: r.endReason,
  suspicious: r.suspicious,
  suspiciousAt: r.suspiciousAt,
});

const encodeCursor = (r: { createdAt: Date; id: string }) =>
  Buffer.from(JSON.stringify({ t: r.createdAt.toISOString(), id: r.id })).toString('base64url');
const decodeCursor = (c: string): { t: Date; id: string } | null => {
  try {
    const o = JSON.parse(Buffer.from(c, 'base64url').toString('utf8')) as { t: string; id: string };
    const t = new Date(o.t);
    return Number.isNaN(t.getTime()) || typeof o.id !== 'string' ? null : { t, id: o.id };
  } catch {
    return null;
  }
};

/** Historial durable de sesiones (data-model.md `sessions`). Escrituras al primario; lecturas por `read`. */
export class PrismaSessionHistoryRepository implements SessionHistoryRepository {
  constructor(private readonly db: Clients<AuthPrismaClient>) {}

  async open(
    r: Omit<SessionHistoryRecord, 'endedAt' | 'endReason' | 'suspicious' | 'suspiciousAt'>,
  ) {
    await this.db.write.session.create({
      data: {
        id: r.id,
        userId: r.userId,
        device: r.device,
        ip: r.ip,
        country: r.country,
        createdAt: r.createdAt,
      },
    });
  }

  async close(ids: string[], reason: SessionEndReason, at: Date) {
    if (ids.length === 0) return;
    await this.db.write.session.updateMany({
      where: { id: { in: ids }, endedAt: null },
      data: { endedAt: at, endReason: reason },
    });
  }

  async findOpenByUser(userId: string) {
    const rows = await this.db.read.session.findMany({ where: { userId, endedAt: null } });
    return rows.map(toRecord);
  }

  async markSuspicious(ids: string[], at: Date) {
    if (ids.length === 0) return;
    await this.db.write.session.updateMany({
      where: { id: { in: ids } },
      data: { suspicious: true, suspiciousAt: at },
    });
  }

  async listByUser(
    userId: string,
    opts: { limit: number; cursor?: string },
  ): Promise<Page<SessionHistoryRecord>> {
    const cur = opts.cursor ? decodeCursor(opts.cursor) : null;
    const rows = await this.db.read.session.findMany({
      where: {
        userId,
        ...(cur
          ? { OR: [{ createdAt: { lt: cur.t } }, { createdAt: cur.t, id: { lt: cur.id } }] }
          : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: opts.limit + 1,
    });
    const items = rows.slice(0, opts.limit);
    const last = items[items.length - 1];
    return {
      items: items.map(toRecord),
      nextCursor: rows.length > opts.limit && last ? encodeCursor(last) : null,
    };
  }
}
