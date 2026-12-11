import type { AuditLog, SecurityEventInput } from '../../application/ports/audit-log.js';
import type { Page } from '../../application/ports/session-history-repository.js';
import type {
  SecurityEventFilter,
  SecurityEventRecord,
  SecurityEventRepository,
} from '../../application/ports/security-event-repository.js';
import type { Clients, AuthPrismaClient } from './client.js';
import { encodeCursor, requireCursor } from './cursor.js';

/** Registra eventos de seguridad (data-model.md security_events).  */
export class PrismaAuditLog implements AuditLog {
  constructor(private readonly db: Clients<AuthPrismaClient>) {}

  async record(event: SecurityEventInput): Promise<void> {
    await this.db.write.securityEvent.create({
      data: {
        type: event.type,
        userId: event.userId ?? null,
        ip: event.ip,
        requestId: event.requestId.slice(0, 64),
        metadata: sanitize(event.metadata ?? {}),
      },
    });
  }
}

const FORBIDDEN_KEYS = /pass(word)?|token|secret|link|authorization|cookie/i;

/** Defensa en profundidad: elimina claves que parezcan contraseñas, tokens o enlaces. */
export function sanitize(
  metadata: Record<string, unknown>,
): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(metadata)) {
    if (FORBIDDEN_KEYS.test(k)) continue;
    if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')
      out[k] = v;
    else out[k] = JSON.stringify(v);
  }
  return out;
}

/** Consulta paginada de eventos (US7). Es una lectura que no decide accesos: usa el cliente `read`. */
export class PrismaSecurityEventRepository implements SecurityEventRepository {
  constructor(private readonly db: Clients<AuthPrismaClient>) {}

  async list(
    filter: SecurityEventFilter,
    opts: { limit: number; cursor?: string },
  ): Promise<Page<SecurityEventRecord>> {
    const cur = requireCursor(opts.cursor);
    const rows = await this.db.read.securityEvent.findMany({
      where: {
        ...(filter.userId ? { userId: filter.userId } : {}),
        ...(filter.type ? { type: filter.type } : {}),
        ...(filter.types ? { type: { in: [...filter.types] } } : {}),
        ...(filter.involving
          ? {
              AND: [
                {
                  OR: [
                    { userId: filter.involving },
                    { metadata: { path: ['actorId'], equals: filter.involving } },
                  ],
                },
              ],
            }
          : {}),
        ...(filter.from || filter.to
          ? {
              createdAt: {
                ...(filter.from ? { gte: filter.from } : {}),
                ...(filter.to ? { lte: filter.to } : {}),
              },
            }
          : {}),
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
      items: items.map((r) => ({
        id: r.id,
        type: r.type as SecurityEventRecord['type'],
        userId: r.userId,
        ip: r.ip,
        requestId: r.requestId,
        metadata: r.metadata as Record<string, unknown>,
        createdAt: r.createdAt,
      })),
      nextCursor: rows.length > opts.limit && last ? encodeCursor(last) : null,
    };
  }
}
