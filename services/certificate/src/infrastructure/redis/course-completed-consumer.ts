import { randomUUID } from 'node:crypto';
import type { Redis } from '@eis/shared';
import type { AppLogger } from '../../application/ports/index.js';
import type { IssueCertificateUseCase } from '../../application/use-cases/issue-certificate.js';

export const PROGRESS_STREAM = 'progress:events';
const GROUP = 'certificate';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseCompleted(
  raw: string | undefined,
): { userId: string; courseId: string; completedAt: Date } | null {
  try {
    const p = JSON.parse(raw ?? '') as {
      userId?: unknown;
      courseId?: unknown;
      completedAt?: unknown;
    };
    if (
      typeof p.userId !== 'string' ||
      typeof p.courseId !== 'string' ||
      typeof p.completedAt !== 'string'
    )
      return null;
    // Los ids se usan en rutas de las API internas: solo UUID.
    if (!UUID.test(p.userId) || !UUID.test(p.courseId)) return null;
    const at = new Date(p.completedAt);
    return Number.isNaN(at.getTime())
      ? null
      : { userId: p.userId, courseId: p.courseId, completedAt: at };
  } catch {
    return null;
  }
}

export interface ConsumerOptions {
  /** Conexión propia: `XREADGROUP ... BLOCK` bloquea la conexión que lo ejecuta. */
  redis: Redis;
  issue: IssueCertificateUseCase;
  logger: AppLogger;
  consumerName?: string;
  blockMs?: number;
  batchSize?: number;
  /** Tiempo tras el cual un mensaje sin confirmar (de otra instancia o fallido) se reclama. */
  claimIdleMs?: number;
}

/**
 * Consume `course.completed` con un grupo de consumidores (al-menos-una-vez). Un mensaje se confirma
 * (`XACK`) solo si se emitió, ya existía o se omitió; si `auth` o el catálogo no responden NO se confirma y
 * otra pasada lo reclama con `XAUTOCLAIM`.
 */
export class CourseCompletedConsumer {
  private readonly consumer: string;
  private running = false;
  private loop: Promise<void> = Promise.resolve();
  private groupReady = false;

  constructor(private readonly o: ConsumerOptions) {
    this.consumer = o.consumerName ?? `certificate-${randomUUID().slice(0, 8)}`;
  }

  private async ensureGroup() {
    if (this.groupReady) return;
    try {
      await this.o.redis.xgroup('CREATE', PROGRESS_STREAM, GROUP, '0', 'MKSTREAM');
    } catch (err) {
      if (!String(err).includes('BUSYGROUP')) throw err;
    }
    this.groupReady = true;
  }

  private async handle(id: string, fields: string[]): Promise<boolean> {
    const m: Record<string, string> = {};
    for (let i = 0; i < fields.length; i += 2) m[fields[i] as string] = fields[i + 1] as string;
    if (m['type'] === 'course.completed') {
      const p = parseCompleted(m['payload']);
      if (!p) {
        this.o.logger.error({ id }, 'progress:events: course.completed malformado, se descarta');
      } else {
        try {
          await this.o.issue.execute({
            userId: p.userId,
            courseId: p.courseId,
            completedAt: p.completedAt,
            requestId: m['requestId'] ?? id,
          });
        } catch (err) {
          this.o.logger.warn({ id, err: String(err) }, 'certificado: se reintentará');
          return false; // sin XACK: se reclama más tarde
        }
      }
    }
    await this.o.redis.xack(PROGRESS_STREAM, GROUP, id);
    return true;
  }

  /** Procesa lo reclamable y lo nuevo una vez. Devuelve cuántos mensajes se confirmaron. */
  async runOnce(block = false): Promise<number> {
    await this.ensureGroup();
    let n = 0;
    const claimed = (await this.o.redis.xautoclaim(
      PROGRESS_STREAM,
      GROUP,
      this.consumer,
      this.o.claimIdleMs ?? 60_000,
      '0-0',
      'COUNT',
      this.o.batchSize ?? 20,
    )) as [string, Array<[string, string[]]>, ...unknown[]];
    for (const [id, fields] of claimed[1] ?? []) {
      if (!fields) continue;
      if (await this.handle(id, fields)) n++;
    }
    const args: Array<string | number> = [
      'GROUP',
      GROUP,
      this.consumer,
      'COUNT',
      this.o.batchSize ?? 20,
    ];
    if (block) args.push('BLOCK', this.o.blockMs ?? 2_000);
    args.push('STREAMS', PROGRESS_STREAM, '>');
    const res = (await (
      this.o.redis as unknown as { xreadgroup: (...a: unknown[]) => Promise<unknown> }
    ).xreadgroup(...args)) as Array<[string, Array<[string, string[]]>]> | null;
    for (const [, entries] of res ?? []) {
      for (const [id, fields] of entries) if (await this.handle(id, fields)) n++;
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
            'progress:events: error al consumir, se reintentará',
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
