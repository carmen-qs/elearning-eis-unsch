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

// ---------------------------------------------------------------------------------------------
// US1: lectura pública
// ---------------------------------------------------------------------------------------------
import type { CatalogCache } from '../../../src/application/ports/catalog-cache.js';
import type {
  CategoryDto,
  CatalogReadModel,
  CourseDetailDto,
  CoursePageDto,
  CourseSummaryDto,
  ReviewPageDto,
} from '../../../src/application/ports/catalog-read-model.js';
import type { CatalogQuery } from '../../../src/domain/catalog-query.js';

/** Caché en memoria con la misma semántica que Redis (versiones, TTL registrado y candado NX). */
export class FakeCatalogCache implements CatalogCache {
  readonly versions = new Map<string, number>();
  readonly values = new Map<string, string>();
  readonly sets: Array<{ key: string; value: string; ttlSeconds: number }> = [];
  readonly locks = new Map<string, string>();
  calls = 0;
  /** Simula Redis caído. */
  failing = false;
  /** Simula Redis colgado en `get`. */
  hangOnGet = false;
  failOnSet = false;
  /** Gancho para simular que otra instancia llena la caché justo antes de obtener el candado. */
  onAcquire?: () => void;
  private nextToken = 1;

  private guard() {
    this.calls++;
    if (this.failing) throw new Error('Redis caído');
  }
  async version(key: string) {
    this.guard();
    return this.versions.get(key) ?? 0;
  }
  bump(key: string) {
    this.versions.set(key, (this.versions.get(key) ?? 0) + 1);
  }
  async get(key: string) {
    this.guard();
    if (this.hangOnGet) return new Promise<string | null>(() => undefined);
    return this.values.get(key) ?? null;
  }
  async set(key: string, value: string, ttlSeconds: number) {
    this.guard();
    if (this.failOnSet) throw new Error('no se pudo escribir');
    this.sets.push({ key, value, ttlSeconds });
    this.values.set(key, value);
  }
  async acquireLock(key: string) {
    this.guard();
    this.onAcquire?.();
    if (this.locks.has(key)) return null;
    const token = `t${this.nextToken++}`;
    this.locks.set(key, token);
    return token;
  }
  async releaseLock(key: string, token: string) {
    this.guard();
    if (this.locks.get(key) === token) this.locks.delete(key);
  }
}

export const cat = (slug = 'datos', name = 'Datos'): CategoryDto => ({
  id: `cat-${slug}`,
  slug,
  name,
  description: '',
});

export function courseSummary(over: Partial<CourseSummaryDto> = {}): CourseSummaryDto {
  return {
    id: 'c1',
    slug: 'sql-basico-a1b2c3',
    title: 'SQL básico',
    category: cat(),
    teacher: { id: 't1', name: 'Ana Pérez' },
    durationSeconds: 1200,
    modality: 'paid',
    priceCents: 9900,
    currency: 'PEN',
    accessWindow: null,
    rating: { average: 4.5, count: 2 },
    status: 'published',
    available: true,
    publishedAt: '2026-12-01T10:00:00.000Z',
    ...over,
  };
}

export function courseDetail(over: Partial<CourseDetailDto> = {}): CourseDetailDto {
  return {
    ...courseSummary(),
    description: 'SQL desde cero',
    lessonCount: 2,
    sections: [
      {
        id: 's1',
        title: 'Introducción',
        position: 1,
        lessons: [
          { id: 'l1', title: 'Qué es SQL', durationSeconds: 600, position: 1 },
          { id: 'l2', title: 'SELECT', durationSeconds: 600, position: 2 },
        ],
      },
    ],
    ...over,
  };
}

/** Modelo de lectura falso: cuenta las llamadas para comprobar que la caché evita la base de datos. */
export class FakeReadModel implements CatalogReadModel {
  readonly calls = { list: 0, course: 0, reviews: 0, categories: 0 };
  readonly lastQueries: CatalogQuery[] = [];
  page: CoursePageDto = { items: [courseSummary()], page: 1, pageSize: 12, total: 1 };
  courses = new Map<string, CourseDetailDto>([['sql-basico-a1b2c3', courseDetail()]]);
  reviewPages = new Map<string, ReviewPageDto>();
  categories: CategoryDto[] = [cat()];
  delayMs = 0;

  private async wait() {
    if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
  }
  async listCourses(query: CatalogQuery) {
    this.calls.list++;
    this.lastQueries.push(query);
    await this.wait();
    return structuredClone(this.page);
  }
  async getCourse(slug: string) {
    this.calls.course++;
    await this.wait();
    const c = this.courses.get(slug);
    return c ? structuredClone(c) : null;
  }
  async listReviews(slug: string) {
    this.calls.reviews++;
    await this.wait();
    const r = this.reviewPages.get(slug);
    return r ? structuredClone(r) : null;
  }
  async listCategories() {
    this.calls.categories++;
    await this.wait();
    return structuredClone(this.categories);
  }
}
