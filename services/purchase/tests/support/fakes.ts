import { randomUUID } from 'node:crypto';
import { couponProblem } from '../../src/domain/coupon.js';
import type {
  ComplaintRecord,
  AppLogger,
  Clock,
  CouponRecord,
  CourseDirectory,
  CourseInfo,
  DomainEvent,
  EnrollmentRecord,
  IdempotencyRecord,
  IdempotencyStore,
  PaymentRecord,
  Page,
  PurchaseReader,
  RateLimiter,
  StoredResponse,
  Tx,
  UnitOfWork,
} from '../../src/application/ports/index.js';

export class FakeClock implements Clock {
  constructor(public current = new Date('2026-12-01T12:00:00Z')) {}
  now() {
    return new Date(this.current);
  }
  advance(ms: number) {
    this.current = new Date(this.current.getTime() + ms);
  }
}

export const silentLogger: AppLogger = { info() {}, warn() {}, error() {} };

/** Base de datos en memoria con las mismas reglas de unicidad que el esquema real. */
export class MemoryStore implements UnitOfWork, PurchaseReader {
  payments = new Map<string, PaymentRecord>();
  enrollments = new Map<string, EnrollmentRecord>();
  coupons = new Map<string, CouponRecord & { createdBy?: string }>();
  events: DomainEvent[] = [];
  audit: Array<{ action: string; entityId: string }> = [];
  failNextCommit = false;
  /** Spec 018: Libro de Reclamaciones. */
  complaints: ComplaintRecord[] = [];
  complaintSeq = new Map<number, number>();

  async run<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    // Copia superficial para poder revertir (transacción simulada).
    const snap = {
      payments: new Map([...this.payments].map(([k, v]) => [k, { ...v }])),
      enrollments: new Map([...this.enrollments].map(([k, v]) => [k, { ...v }])),
      coupons: new Map([...this.coupons].map(([k, v]) => [k, { ...v }])),
      events: [...this.events],
      audit: [...this.audit],
      complaints: [...this.complaints],
      complaintSeq: new Map(this.complaintSeq),
    };
    try {
      const out = await fn(this.tx());
      if (this.failNextCommit) {
        this.failNextCommit = false;
        throw new Error('commit falló');
      }
      return out;
    } catch (err) {
      Object.assign(this, snap);
      throw err;
    }
  }

  async listComplaints(cursor: string | null, limit: number) {
    const all = [...this.complaints].sort((a, b) => b.year - a.year || b.seq - a.seq);
    const start = cursor ? all.findIndex((c) => c.id === cursor) + 1 : 0;
    const items = all.slice(start, start + limit);
    const more = start + limit < all.length;
    return { items, nextCursor: more ? items.at(-1)!.id : null };
  }

  private codeOf(id: string | null) {
    return id ? (this.coupons.get(id)?.code ?? null) : null;
  }

  private tx(): Tx {
    return {
      lockUserCourse: async () => undefined,
      payments: {
        insert: async (p) => {
          const dup = [...this.payments.values()].find(
            (x) => x.userId === p.userId && x.idempotencyKey === p.idempotencyKey,
          );
          if (dup) return 'idempotency_conflict';
          if (p.tokenHash && [...this.payments.values()].some((x) => x.tokenHash === p.tokenHash))
            return 'token_reused';
          const pend = [...this.payments.values()].find(
            (x) => x.userId === p.userId && x.courseId === p.courseId && x.status === 'PENDING',
          );
          if (pend && p.status === 'PENDING') return 'pending_exists';
          this.payments.set(p.id, {
            ...p,
            couponCode: this.codeOf(p.couponId),
            updatedAt: p.createdAt,
          });
          return 'inserted';
        },
        findByKey: async (userId, key) =>
          [...this.payments.values()].find(
            (x) => x.userId === userId && x.idempotencyKey === key,
          ) ?? null,
        lock: async (id) => {
          const p = this.payments.get(id);
          return p ? { ...p, couponCode: this.codeOf(p.couponId) } : null;
        },
        resolve: async (id, to, now) => {
          const p = this.payments.get(id);
          if (p && p.status === 'PENDING') {
            p.status = to.status;
            p.gatewayChargeId = to.chargeId ?? p.gatewayChargeId;
            p.rejectReason = to.reason ?? null;
            p.updatedAt = now;
          }
        },
        markCharge: async (id, chargeId, threeDs) => {
          const p = this.payments.get(id);
          if (p && p.status === 'PENDING') {
            p.gatewayChargeId = chargeId ?? p.gatewayChargeId;
            p.threeDsRequired = threeDs;
          }
        },
        findPendingThreeDs: async (userId, courseId) =>
          [...this.payments.values()].find(
            (x) =>
              x.userId === userId &&
              x.courseId === courseId &&
              x.status === 'PENDING' &&
              x.threeDsRequired,
          )?.id ?? null,
        claimThreeDs: async (id) => {
          const p = this.payments.get(id);
          if (!p || p.status !== 'PENDING' || !p.threeDsRequired) return false;
          p.threeDsRequired = false;
          return true;
        },
        markCouponReleased: async (id) => {
          const p = this.payments.get(id);
          if (p) p.couponReleased = true;
        },
        claimPendingIds: async (olderThan, limit) =>
          [...this.payments.values()]
            .filter((p) => p.status === 'PENDING' && p.createdAt <= olderThan)
            .slice(0, limit)
            .map((p) => p.id),
      },
      enrollments: {
        find: async (u, c) =>
          [...this.enrollments.values()].find((e) => e.userId === u && e.courseId === c) ?? null,
        insert: async (e) => {
          if (
            [...this.enrollments.values()].some(
              (x) => x.userId === e.userId && x.courseId === e.courseId,
            )
          )
            return false;
          this.enrollments.set(e.id, { ...e });
          return true;
        },
        claimExpired: async (now, limit) => {
          const due = [...this.enrollments.values()]
            .filter(
              (e) =>
                e.type === 'FREE' && e.expiresAt && e.expiresAt <= now && !this.notified.has(e.id),
            )
            .slice(0, limit);
          for (const e of due) this.notified.add(e.id);
          return due;
        },
      },
      coupons: {
        reserve: async (code, now) => {
          const c = [...this.coupons.values()].find((x) => x.code === code);
          if (!c) return { ok: false, problem: 'COUPON_NOT_FOUND' };
          const problem = couponProblem(c, now);
          if (problem) return { ok: false, problem };
          c.usedCount++;
          return { ok: true, coupon: { ...c } };
        },
        release: async (id) => {
          const c = this.coupons.get(id);
          if (c && c.usedCount > 0) c.usedCount--;
        },
        insert: async (c) => {
          if ([...this.coupons.values()].some((x) => x.code === c.code)) return 'duplicate';
          this.coupons.set(c.id, { ...c });
          return 'inserted';
        },
        deactivate: async (id) => {
          const c = this.coupons.get(id);
          if (!c) return null;
          c.active = false;
          return { ...c };
        },
      },
      audit: {
        record: async (e) => void this.audit.push({ action: e.action, entityId: e.entityId }),
      },
      outbox: { add: async (events) => void this.events.push(...events) },
      complaints: {
        nextSeq: async (year) => {
          const n = (this.complaintSeq.get(year) ?? 0) + 1;
          this.complaintSeq.set(year, n);
          return n;
        },
        insert: async (c) => {
          this.complaints.push({ ...c });
        },
      },
      gatewayEvents: {
        register: async (eventId) => {
          if (this.gatewayEvents.has(eventId)) return false;
          this.gatewayEvents.add(eventId);
          return true;
        },
      },
    };
  }

  notified = new Set<string>();
  gatewayEvents = new Set<string>();

  addCoupon(c: Partial<CouponRecord> & { code: string }): CouponRecord {
    const rec: CouponRecord = {
      id: randomUUID(),
      discountPct: 20,
      validFrom: new Date('2026-11-01T00:00:00Z'),
      validUntil: new Date('2027-01-01T00:00:00Z'),
      maxUses: 10,
      usedCount: 0,
      active: true,
      createdAt: new Date('2026-11-01T00:00:00Z'),
      ...c,
    };
    this.coupons.set(rec.id, rec);
    return rec;
  }

  // ---- lecturas
  async listPayments(userId: string, page: number, pageSize: number): Promise<Page<PaymentRecord>> {
    const all = [...this.payments.values()]
      .filter((p) => p.userId === userId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return {
      items: all.slice((page - 1) * pageSize, page * pageSize),
      page,
      pageSize,
      total: all.length,
    };
  }
  async getPayment(userId: string, id: string) {
    const p = this.payments.get(id);
    return p && p.userId === userId ? p : null;
  }
  async hasProcessedGatewayEvent(eventId: string) {
    return this.gatewayEvents.has(eventId);
  }
  async getPaymentById(id: string) {
    return this.payments.get(id) ?? null;
  }
  async listEnrollments(userId: string) {
    return [...this.enrollments.values()].filter((e) => e.userId === userId);
  }
  async findEnrollment(userId: string, courseId: string) {
    return (
      [...this.enrollments.values()].find((e) => e.userId === userId && e.courseId === courseId) ??
      null
    );
  }
  async listCoupons(page: number, pageSize: number): Promise<Page<CouponRecord>> {
    const all = [...this.coupons.values()];
    return {
      items: all.slice((page - 1) * pageSize, page * pageSize),
      page,
      pageSize,
      total: all.length,
    };
  }
  async findCouponByCode(code: string) {
    return [...this.coupons.values()].find((c) => c.code === code) ?? null;
  }
}

export class MemoryIdempotency implements IdempotencyStore {
  map = new Map<string, IdempotencyRecord>();
  down = false;
  private k = (u: string, key: string) => `${u}:${key}`;
  async reserve(userId: string, key: string, fingerprint: string) {
    if (this.down) throw new Error('redis caído');
    const existing = this.map.get(this.k(userId, key));
    if (existing) return { kind: 'existing' as const, record: existing };
    this.map.set(this.k(userId, key), { state: 'processing', fingerprint });
    return { kind: 'acquired' as const };
  }
  async complete(userId: string, key: string, fingerprint: string, response: StoredResponse) {
    this.map.set(this.k(userId, key), { state: 'completed', fingerprint, response });
  }
  async release(userId: string, key: string) {
    this.map.delete(this.k(userId, key));
  }
}

export class MemoryRateLimiter implements RateLimiter {
  hits = 0;
  constructor(public limit = 100) {}
  async hit() {
    this.hits++;
    return this.hits <= this.limit
      ? { allowed: true, retryAfterSeconds: 0 }
      : { allowed: false, retryAfterSeconds: 300 };
  }
}

export class MemoryCourses implements CourseDirectory {
  courses = new Map<string, CourseInfo>();
  down = false;
  add(c: Partial<CourseInfo> & { slug: string }): CourseInfo {
    const rec: CourseInfo = {
      id: randomUUID(),
      title: 'Curso de prueba',
      modality: 'paid',
      priceCents: 10_000,
      accessWindow: null,
      available: true,
      ...c,
    };
    this.courses.set(rec.slug, rec);
    return rec;
  }
  async getBySlug(slug: string) {
    if (this.down) {
      const { CourseDirectoryUnavailableError } =
        await import('../../src/application/ports/index.js');
      throw new CourseDirectoryUnavailableError();
    }
    return this.courses.get(slug) ?? null;
  }
}
