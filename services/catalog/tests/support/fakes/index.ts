import type { AuditEntry, AuditLog } from '../../../src/application/ports/audit-log.js';
import type {
  CacheBump,
  CacheInvalidator,
} from '../../../src/application/ports/cache-invalidator.js';
import type { CdnPurger, PurgeRequest } from '../../../src/application/ports/cdn-purger.js';
import type { Clock } from '../../../src/application/ports/clock.js';
import type {
  DomainEvent,
  EventPublisher,
} from '../../../src/application/ports/event-publisher.js';
import type { AppLogger } from '../../../src/application/ports/logger.js';
import type { OutboxEntry, OutboxRow, OutboxStore } from '../../../src/application/ports/outbox.js';

/** Reloj controlable para pruebas. */
export class FakeClock implements Clock {
  constructor(private current = new Date('2026-12-01T10:00:00.000Z')) {}
  now() {
    return new Date(this.current);
  }
  advance(ms: number) {
    this.current = new Date(this.current.getTime() + ms);
  }
}

export class FakeLogger implements AppLogger {
  readonly lines: Array<{
    level: 'info' | 'warn' | 'error';
    obj: Record<string, unknown>;
    msg: string;
  }> = [];
  info(obj: Record<string, unknown>, msg: string) {
    this.lines.push({ level: 'info', obj, msg });
  }
  warn(obj: Record<string, unknown>, msg: string) {
    this.lines.push({ level: 'warn', obj, msg });
  }
  error(obj: Record<string, unknown>, msg: string) {
    this.lines.push({ level: 'error', obj, msg });
  }
  ofLevel(level: 'info' | 'warn' | 'error') {
    return this.lines.filter((l) => l.level === level);
  }
}

type StoredRow = OutboxRow & {
  availableAt: Date;
  processedAt: Date | null;
  lastError: string | null;
};

/** Outbox en memoria con la misma semántica de arriendo que el adaptador de Prisma. */
export class FakeOutbox implements OutboxStore {
  readonly rows: StoredRow[] = [];
  private nextId = 1;
  constructor(private readonly clock: Clock) {}

  async add(entries: OutboxEntry[]) {
    for (const e of entries) {
      this.rows.push({
        id: this.nextId++,
        kind: e.kind,
        payload: e.payload,
        attempts: 0,
        createdAt: this.clock.now(),
        availableAt: this.clock.now(),
        processedAt: null,
        lastError: null,
      } as StoredRow);
    }
  }
  async claim(limit: number, leaseMs: number, now: Date) {
    const due = this.rows
      .filter((r) => r.processedAt === null && r.availableAt <= now)
      .sort((a, b) => a.id - b.id)
      .slice(0, limit);
    for (const r of due) r.availableAt = new Date(now.getTime() + leaseMs);
    return due.map((r) => ({ ...r }) as OutboxRow);
  }
  async markProcessed(id: number, now: Date) {
    const r = this.rows.find((x) => x.id === id)!;
    r.processedAt = now;
  }
  async markFailed(id: number, error: string, retryAt: Date) {
    const r = this.rows.find((x) => x.id === id)!;
    r.attempts += 1;
    r.lastError = error;
    r.availableAt = retryAt;
  }
  async oldestPendingAgeMs(now: Date) {
    const pending = this.rows.filter((r) => r.processedAt === null);
    if (pending.length === 0) return null;
    return now.getTime() - Math.min(...pending.map((r) => r.createdAt.getTime()));
  }
  async deleteProcessedBefore(before: Date) {
    const keep = this.rows.filter((r) => !(r.processedAt && r.processedAt < before));
    const removed = this.rows.length - keep.length;
    this.rows.splice(0, this.rows.length, ...keep);
    return removed;
  }
  pending() {
    return this.rows.filter((r) => r.processedAt === null);
  }
}

export class FakeCdnPurger implements CdnPurger {
  readonly calls: PurgeRequest[] = [];
  failWith: Error | null = null;
  async purge(req: PurgeRequest) {
    if (this.failWith) throw this.failWith;
    this.calls.push(req);
  }
}

export class FakeEventPublisher implements EventPublisher {
  readonly events: DomainEvent[] = [];
  failWith: Error | null = null;
  async publish(e: DomainEvent) {
    if (this.failWith) throw this.failWith;
    this.events.push(e);
  }
}

export class FakeCacheInvalidator implements CacheInvalidator {
  readonly bumps: CacheBump[] = [];
  failWith: Error | null = null;
  async bump(b: CacheBump) {
    if (this.failWith) throw this.failWith;
    this.bumps.push(b);
  }
}

export class FakeAuditLog implements AuditLog {
  readonly entries: AuditEntry[] = [];
  async record(e: AuditEntry) {
    this.entries.push(e);
  }
}
