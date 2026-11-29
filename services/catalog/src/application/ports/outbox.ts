import type { TxHandle } from './audit-log.js';
import type { CacheBump } from './cache-invalidator.js';
import type { DomainEvent } from './event-publisher.js';

/** Payload de una fila `cache`; `categorySlug` permite purgar `?category=<slug>` (contracts). */
export interface CachePayload extends CacheBump {
  categorySlug?: string;
  requestId?: string;
}

/** `data-model.md` `outbox.kind` */
export type OutboxEntry =
  { kind: 'cache'; payload: CachePayload } | { kind: 'event'; payload: DomainEvent };

export type OutboxRow = {
  id: number;
  attempts: number;
  createdAt: Date;
} & OutboxEntry;

/** Lo que usan los casos de uso: encolar en la misma transacción del cambio de negocio. */
export interface Outbox {
  add(entries: OutboxEntry[], tx?: TxHandle): Promise<void>;
}

/** Lo que usa el relé (ADR-016): arriendo de filas, confirmación, reintento y retención. */
export interface OutboxStore extends Outbox {
  /** Toma hasta `limit` filas vencidas y las arrienda `leaseMs` (otro relé no las ve). */
  claim(limit: number, leaseMs: number, now: Date): Promise<OutboxRow[]>;
  markProcessed(id: number, now: Date): Promise<void>;
  markFailed(id: number, error: string, retryAt: Date): Promise<void>;
  /** Antigüedad de la fila pendiente más vieja, o `null` si no hay. */
  oldestPendingAgeMs(now: Date): Promise<number | null>;
  deleteProcessedBefore(before: Date): Promise<number>;
}
