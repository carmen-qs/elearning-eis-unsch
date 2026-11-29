import { randomUUID } from 'node:crypto';
import type { Redis } from '@eis/shared';
import type { AppLogger } from '../../application/ports/index.js';
import type { ProgressPrismaClient } from './client.js';

export const PURCHASE_STREAM = 'purchase:events';
const GROUP = 'progress';

export interface EnrollmentEvent {
  type: string;
  occurredAt: string;
  payload: { userId?: string; courseId?: string; expiresAt?: string | null; expiredAt?: string };
}

/** Aplica un evento a la proyección. Idempotente: repetirlo deja el mismo resultado. */
export async function applyEnrollmentEvent(
  db: ProgressPrismaClient,
  e: EnrollmentEvent,
): Promise<boolean> {
  const { userId, courseId } = e.payload;
  if (!userId || !courseId) return false;
  if (e.type === 'enrollment.created') {
    const expiresAt = e.payload.expiresAt ? new Date(e.payload.expiresAt) : null;
    // Si el vencimiento llegó antes que la creación, se conserva (DO NOTHING).
    await db.$executeRaw`
      INSERT INTO progress.enrollments (user_id, course_id, expires_at)
      VALUES (${userId}::uuid, ${courseId}::uuid, ${expiresAt}::timestamptz)
      ON CONFLICT (user_id, course_id) DO NOTHING`;
    return true;
  }
  if (e.type === 'enrollment.expired') {
    const at = new Date(e.payload.expiredAt ?? e.occurredAt);
    await db.$executeRaw`
      INSERT INTO progress.enrollments (user_id, course_id, expires_at)
      VALUES (${userId}::uuid, ${courseId}::uuid, ${at}::timestamptz)
      ON CONFLICT (user_id, course_id)
      DO UPDATE SET expires_at = LEAST(COALESCE(progress.enrollments.expires_at, EXCLUDED.expires_at), EXCLUDED.expires_at),
                    updated_at = now()`;
    return true;
  }
  return false; // payment.confirmed y otros: no interesan al catálogo
}

export interface ConsumerOptions {
  /** Conexión propia: `XREADGROUP ... BLOCK` bloquea la conexión que lo ejecuta. */
  redis: Redis;
  db: ProgressPrismaClient;
  logger: AppLogger;
  consumerName?: string;
  blockMs?: number;
  batchSize?: number;
  /** Tiempo tras el cual un mensaje sin confirmar de otra instancia se reclama. */
  claimIdleMs?: number;
  /** Tras aplicar un evento (p. ej. para invalidar la copia de acceso en Redis). */
  onApplied?: (userId: string, courseId: string) => Promise<void>;
}

/**
 * Consume `purchase:events` con un grupo de consumidores (entrega al-menos-una-vez, `XACK` tras
 * aplicar). Cada instancia del catálogo es un consumidor; los pendientes de instancias caídas se
 * reclaman con `XAUTOCLAIM`.
 */
export class PurchaseEventsConsumer {
  private readonly consumer: string;
  private running = false;
  private loop: Promise<void> = Promise.resolve();
  private groupReady = false;

  constructor(private readonly o: ConsumerOptions) {
    this.consumer = o.consumerName ?? `progress-${randomUUID().slice(0, 8)}`;
  }

  private async ensureGroup() {
    if (this.groupReady) return;
    try {
      await this.o.redis.xgroup('CREATE', PURCHASE_STREAM, GROUP, '0', 'MKSTREAM');
    } catch (err) {
      if (!String(err).includes('BUSYGROUP')) throw err;
    }
    this.groupReady = true;
  }

  private async handle(id: string, fields: string[]) {
    const m: Record<string, string> = {};
    for (let i = 0; i < fields.length; i += 2) m[fields[i] as string] = fields[i + 1] as string;
    try {
      const payload = JSON.parse(m['payload'] ?? '{}') as EnrollmentEvent['payload'];
      const applied = await applyEnrollmentEvent(this.o.db, {
        type: m['type'] ?? '',
        occurredAt: m['occurredAt'] ?? '',
        payload,
      });
      if (applied && payload.userId && payload.courseId) {
        await this.o.onApplied?.(payload.userId, payload.courseId);
      }
    } catch (err) {
      // Un evento malformado no debe bloquear el grupo: se registra y se confirma.
      if (err instanceof SyntaxError) {
        this.o.logger.error({ id }, 'purchase:events: mensaje malformado, se descarta');
      } else {
        throw err; // fallo transitorio de base de datos: no se confirma y se reintenta
      }
    }
    await this.o.redis.xack(PURCHASE_STREAM, GROUP, id);
  }

  /** Procesa lo reclamable y lo nuevo una vez. Devuelve cuántos mensajes se aplicaron. */
  async runOnce(block = false): Promise<number> {
    await this.ensureGroup();
    let n = 0;
    const claimed = (await this.o.redis.xautoclaim(
      PURCHASE_STREAM,
      GROUP,
      this.consumer,
      this.o.claimIdleMs ?? 60_000,
      '0-0',
      'COUNT',
      this.o.batchSize ?? 50,
    )) as [string, Array<[string, string[]]>, ...unknown[]];
    for (const [id, fields] of claimed[1] ?? []) {
      if (!fields) continue; // mensaje recortado del stream
      await this.handle(id, fields);
      n++;
    }
    const args: Array<string | number> = [
      'GROUP',
      GROUP,
      this.consumer,
      'COUNT',
      this.o.batchSize ?? 50,
    ];
    if (block) args.push('BLOCK', this.o.blockMs ?? 2_000);
    args.push('STREAMS', PURCHASE_STREAM, '>');
    const res = (await (
      this.o.redis as unknown as { xreadgroup: (...a: unknown[]) => Promise<unknown> }
    ).xreadgroup(...args)) as Array<[string, Array<[string, string[]]>]> | null;
    for (const [, entries] of res ?? []) {
      for (const [id, fields] of entries) {
        await this.handle(id, fields);
        n++;
      }
    }
    return n;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.loop = (async () => {
      while (this.running) {
        try {
          await this.runOnce(true);
        } catch (err) {
          this.o.logger.warn(
            { err: String(err) },
            'purchase:events: error al consumir, se reintentará',
          );
          await new Promise((r) => setTimeout(r, 2_000));
        }
      }
    })();
  }

  async stop(): Promise<void> {
    this.running = false;
    this.o.redis.disconnect();
    await this.loop.catch(() => undefined);
  }
}
