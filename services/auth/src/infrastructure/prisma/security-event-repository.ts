import type { AuditLog, SecurityEventInput } from '../../application/ports/audit-log.js';
import type { Clients, AuthPrismaClient } from './client.js';

/** Registra eventos de seguridad (data-model.md security_events). La consulta llega en US7. */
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
