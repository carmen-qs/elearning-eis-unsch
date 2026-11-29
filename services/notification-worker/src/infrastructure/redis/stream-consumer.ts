import { randomUUID } from 'node:crypto';
import type { Redis } from '@eis/shared';
import type { AppLogger, AttemptCounter, DeadLetter } from '../../application/ports/index.js';
import type { ProcessMessageUseCase } from '../../application/use-cases/process-message.js';
import { STREAMS } from '../../domain/planner.js';

export const GROUP = 'notification-worker';
export const DEAD_STREAM = 'notifications:dead';
const ALL = Object.values(STREAMS);

export class RedisAttemptCounter implements AttemptCounter {
  constructor(private readonly redis: Redis) {}
  private key = (s: string, id: string) => `notif:attempts:${s}:${id}`;
  async fail(stream: string, id: string) {
    const k = this.key(stream, id);
    const n = await this.redis.incr(k);
    if (n === 1) await this.redis.expire(k, 86_400);
    return n;
  }
  async clear(stream: string, id: string) {
    await this.redis.del(this.key(stream, id));
  }
}

export class RedisDeadLetter implements DeadLetter {
  constructor(private readonly redis: Redis) {}
  async push(e: {
    stream: string;
    id: string;
    type: string;
    reason: string;
    attempts: number;
    failedAt: Date;
  }) {
    await this.redis.xadd(
      DEAD_STREAM,
      'MAXLEN',
      '~',
      10_000,
      '*',
      'stream',
      e.stream,
      'id',
      e.id,
      'type',
      e.type,
      'reason',
      e.reason,
      'attempts',
      String(e.attempts),
      'failedAt',
      e.failedAt.toISOString(),
    );
  }
}

export interface ConsumerOptions {
  /** Conexión propia: `XREADGROUP ... BLOCK` bloquea la conexión que lo ejecuta. */
  redis: Redis;
  process: ProcessMessageUseCase;
  logger: AppLogger;
  consumerName?: string;
  blockMs?: number;
  batchSize?: number;
  /** Tiempo tras el cual un mensaje pendiente (fallido o de otra instancia) se reclama. */
  claimIdleMs?: number;
}

function fieldsOf(raw: string[]): Record<string, string> {
  const m: Record<string, string> = {};
  for (let i = 0; i < raw.length; i += 2) m[raw[i] as string] = raw[i + 1] as string;
  return m;
}

/** Consumidor multi-stream con grupo (al-menos-una-vez): `XACK` solo si el caso de uso lo indica. */
export class StreamConsumer {
  private readonly consumer: string;
  private running = false;
  private loop: Promise<void> = Promise.resolve();
  private groupsReady = false;

  constructor(private readonly o: ConsumerOptions) {
    this.consumer = o.consumerName ?? `notif-${randomUUID().slice(0, 8)}`;
  }

  private async ensureGroups() {
    if (this.groupsReady) return;
    for (const s of ALL) {
      try {
        await this.o.redis.xgroup('CREATE', s, GROUP, '0', 'MKSTREAM');
      } catch (err) {
        if (!String(err).includes('BUSYGROUP')) throw err;
      }
    }
    this.groupsReady = true;
  }

  private async handle(stream: string, id: string, raw: string[]): Promise<boolean> {
    const outcome = await this.o.process.execute(stream, id, fieldsOf(raw));
    if (outcome === 'ack') {
      await this.o.redis.xack(stream, GROUP, id);
      return true;
    }
    return false;
  }

  /** Reclama los pendientes y lee lo nuevo, una pasada. Devuelve cuántos mensajes se confirmaron. */
  async runOnce(block = false): Promise<number> {
    await this.ensureGroups();
    let n = 0;
    for (const stream of ALL) {
      const claimed = (await this.o.redis.xautoclaim(
        stream,
        GROUP,
        this.consumer,
        this.o.claimIdleMs ?? 30_000,
        '0-0',
        'COUNT',
        this.o.batchSize ?? 20,
      )) as [string, Array<[string, string[]]>, ...unknown[]];
      for (const [id, raw] of claimed[1] ?? []) {
        if (raw && (await this.handle(stream, id, raw))) n++;
      }
    }
    const args: Array<string | number> = [
      'GROUP',
      GROUP,
      this.consumer,
      'COUNT',
      this.o.batchSize ?? 20,
    ];
    if (block) args.push('BLOCK', this.o.blockMs ?? 2_000);
    args.push('STREAMS', ...ALL, ...ALL.map(() => '>'));
    const res = (await (
      this.o.redis as unknown as { xreadgroup: (...a: unknown[]) => Promise<unknown> }
    ).xreadgroup(...args)) as Array<[string, Array<[string, string[]]>]> | null;
    for (const [stream, entries] of res ?? []) {
      for (const [id, raw] of entries) if (await this.handle(stream, id, raw)) n++;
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
          this.o.logger.warn({ err: String(err) }, 'consumidor: error, se reintentará');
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
