import { randomUUID } from 'node:crypto';
import type { Redis } from '@eis/shared';
import type { AppLogger } from '../../application/ports/index.js';
import {
  applyCatalogEvent,
  type CatalogEventDeps,
} from '../../application/use-cases/catalog-events.js';

export const CATALOG_STREAM = 'catalog:events';
const GROUP = 'ai-assistant';

export interface CatalogConsumerOptions {
  /** Conexión propia: `XREADGROUP ... BLOCK` bloquea la conexión que lo ejecuta. */
  redis: Redis;
  deps: CatalogEventDeps;
  logger: AppLogger;
  consumerName?: string;
  blockMs?: number;
  batchSize?: number;
  claimIdleMs?: number;
  /** Tras crear o reiniciar un trabajo de subtítulos (para despertar al trabajador). */
  onQueued?: () => void;
}

/**
 * Consume `catalog:events` en el grupo `ai-assistant` (al-menos-una-vez, `XACK` tras aplicar; los pendientes de
 * instancias caídas se reclaman con `XAUTOCLAIM`). Solo interesan los eventos de video; el resto se confirma.
 */
export class CatalogEventsConsumer {
  private readonly consumer: string;
  private running = false;
  private loop: Promise<void> = Promise.resolve();
  private groupReady = false;

  constructor(private readonly o: CatalogConsumerOptions) {
    this.consumer = o.consumerName ?? `ai-assistant-${randomUUID().slice(0, 8)}`;
  }

  private async ensureGroup() {
    if (this.groupReady) return;
    try {
      await this.o.redis.xgroup('CREATE', CATALOG_STREAM, GROUP, '0', 'MKSTREAM');
    } catch (err) {
      if (!String(err).includes('BUSYGROUP')) throw err;
    }
    this.groupReady = true;
  }

  private async handle(id: string, fields: string[]) {
    const m: Record<string, string> = {};
    for (let i = 0; i < fields.length; i += 2) m[fields[i] as string] = fields[i + 1] as string;
    const type = m['type'] ?? '';
    if (type.startsWith('lesson.video.')) {
      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(m['payload'] ?? '{}') as Record<string, unknown>;
      } catch {
        this.o.logger.error({ id }, 'catalog:events: mensaje malformado, se descarta');
        await this.o.redis.xack(CATALOG_STREAM, GROUP, id);
        return;
      }
      // Un fallo de base de datos o del almacenamiento lanza: no se confirma y se reintenta.
      const r = await applyCatalogEvent(this.o.deps, { type, payload });
      if (r === 'created' || r === 'reset') this.o.onQueued?.();
    }
    await this.o.redis.xack(CATALOG_STREAM, GROUP, id);
  }

  /** Un mensaje que falla queda sin confirmar (se reclama luego) sin frenar al resto del lote. */
  private async handleSafe(id: string, fields: string[]): Promise<void> {
    try {
      await this.handle(id, fields);
    } catch (err) {
      this.o.logger.warn(
        { id, err: String(err) },
        'catalog:events: mensaje con error, se reintentará',
      );
    }
  }

  /** Procesa lo reclamable y lo nuevo una vez. Devuelve cuántos mensajes se leyeron. */
  async runOnce(block = false): Promise<number> {
    try {
      return await this.readOnce(block);
    } catch (err) {
      // Redis reiniciado sin persistencia: el grupo desapareció; se vuelve a crear en la siguiente vuelta.
      if (String(err).includes('NOGROUP')) this.groupReady = false;
      throw err;
    }
  }

  private async readOnce(block: boolean): Promise<number> {
    await this.ensureGroup();
    let n = 0;
    const claimed = (await this.o.redis.xautoclaim(
      CATALOG_STREAM,
      GROUP,
      this.consumer,
      this.o.claimIdleMs ?? 60_000,
      '0-0',
      'COUNT',
      this.o.batchSize ?? 50,
    )) as [string, Array<[string, string[]]>, ...unknown[]];
    for (const [id, fields] of claimed[1] ?? []) {
      if (!fields) continue;
      await this.handleSafe(id, fields);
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
    args.push('STREAMS', CATALOG_STREAM, '>');
    const res = (await (
      this.o.redis as unknown as { xreadgroup: (...a: unknown[]) => Promise<unknown> }
    ).xreadgroup(...args)) as Array<[string, Array<[string, string[]]>]> | null;
    for (const [, entries] of res ?? []) {
      for (const [id, fields] of entries) {
        await this.handleSafe(id, fields);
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
            'catalog:events: error al consumir, se reintentará',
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
