import { Prisma } from './generated/client.js';
import type {
  AuditEntry,
  ComplaintRecord,
  ComplaintWriter,
  CouponRecord,
  CouponWriter,
  DomainEvent,
  EnrollmentRecord,
  EnrollmentWriter,
  PaymentRecord,
  PaymentWriter,
  Tx,
  UnitOfWork,
} from '../../application/ports/index.js';
import { couponProblem } from '../../domain/coupon.js';
import type { PurchasePrismaClient } from './client.js';

type Client = Prisma.TransactionClient;

interface PaymentRow {
  id: string;
  user_id: string;
  course_id: string;
  course_slug: string;
  currency: string;
  original_amount_cents: number;
  amount_cents: number;
  coupon_id: string | null;
  coupon_code: string | null;
  gateway: string;
  gateway_charge_id: string | null;
  status: PaymentRecord['status'];
  reject_reason: string | null;
  idempotency_key: string;
  request_fingerprint: string;
  coupon_released: boolean;
  token_hash: string | null;
  three_ds_required: boolean;
  created_at: Date;
  updated_at: Date;
}

export const toPayment = (r: PaymentRow): PaymentRecord => ({
  id: r.id,
  userId: r.user_id,
  courseId: r.course_id,
  courseSlug: r.course_slug,
  currency: 'PEN',
  originalAmountCents: r.original_amount_cents,
  amountCents: r.amount_cents,
  couponId: r.coupon_id,
  couponCode: r.coupon_code,
  gateway: r.gateway,
  gatewayChargeId: r.gateway_charge_id,
  status: r.status,
  rejectReason: r.reject_reason,
  idempotencyKey: r.idempotency_key,
  requestFingerprint: r.request_fingerprint,
  couponReleased: r.coupon_released,
  tokenHash: r.token_hash,
  threeDsRequired: r.three_ds_required,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

interface EnrollmentRow {
  id: string;
  user_id: string;
  course_id: string;
  course_slug: string;
  type: 'PAID' | 'FREE';
  payment_id: string | null;
  expires_at: Date | null;
  created_at: Date;
}

export const toEnrollment = (r: EnrollmentRow): EnrollmentRecord => ({
  id: r.id,
  userId: r.user_id,
  courseId: r.course_id,
  courseSlug: r.course_slug,
  type: r.type,
  paymentId: r.payment_id,
  expiresAt: r.expires_at,
  createdAt: r.created_at,
});

interface CouponRow {
  id: string;
  code: string;
  discount_pct: number;
  valid_from: Date;
  valid_until: Date;
  max_uses: number;
  used_count: number;
  active: boolean;
  created_at: Date;
}

export const toCoupon = (r: CouponRow): CouponRecord => ({
  id: r.id,
  code: r.code,
  discountPct: r.discount_pct,
  validFrom: r.valid_from,
  validUntil: r.valid_until,
  maxUses: r.max_uses,
  usedCount: r.used_count,
  active: r.active,
  createdAt: r.created_at,
});

const PAYMENT_SELECT = Prisma.sql`
  SELECT p.*, c.code AS coupon_code
    FROM purchase.payments p LEFT JOIN purchase.coupons c ON c.id = p.coupon_id`;

function paymentWriter(tx: Client): PaymentWriter {
  return {
    async insert(p) {
      // ON CONFLICT DO NOTHING: una violación de unicidad aborta la transacción de PostgreSQL.
      const n = await tx.$executeRaw`
        INSERT INTO purchase.payments
          (id, user_id, course_id, course_slug, currency, original_amount_cents, amount_cents, coupon_id,
           gateway, gateway_charge_id, status, reject_reason, idempotency_key, request_fingerprint,
           coupon_released, token_hash, three_ds_required, created_at, updated_at)
        VALUES (${p.id}::uuid, ${p.userId}::uuid, ${p.courseId}::uuid, ${p.courseSlug}, ${p.currency},
                ${p.originalAmountCents}, ${p.amountCents}, ${p.couponId}::uuid, ${p.gateway},
                ${p.gatewayChargeId}, ${p.status}::purchase."PaymentStatus", ${p.rejectReason},
                ${p.idempotencyKey}, ${p.requestFingerprint}, ${p.couponReleased},
                ${p.tokenHash}, ${p.threeDsRequired},
                ${p.createdAt}::timestamptz, ${p.createdAt}::timestamptz)
        ON CONFLICT DO NOTHING`;
      if (n === 1) return 'inserted';
      const byKey = await tx.payment.findUnique({
        where: { userId_idempotencyKey: { userId: p.userId, idempotencyKey: p.idempotencyKey } },
        select: { id: true },
      });
      if (byKey) return 'idempotency_conflict';
      if (p.tokenHash) {
        const byToken = await tx.payment.findUnique({
          where: { tokenHash: p.tokenHash },
          select: { id: true },
        });
        if (byToken) return 'token_reused';
      }
      return 'pending_exists';
    },
    async findByKey(userId, key) {
      const rows = await tx.$queryRaw<PaymentRow[]>`
        ${PAYMENT_SELECT} WHERE p.user_id = ${userId}::uuid AND p.idempotency_key = ${key}`;
      return rows[0] ? toPayment(rows[0]) : null;
    },
    async lock(id) {
      const rows = await tx.$queryRaw<PaymentRow[]>`
        ${PAYMENT_SELECT} WHERE p.id = ${id}::uuid FOR UPDATE OF p`;
      return rows[0] ? toPayment(rows[0]) : null;
    },
    async resolve(id, to, now) {
      await tx.$executeRaw`
        UPDATE purchase.payments
           SET status = ${to.status}::purchase."PaymentStatus",
               gateway_charge_id = COALESCE(${to.chargeId ?? null}, gateway_charge_id),
               reject_reason = ${to.reason ?? null},
               updated_at = ${now}::timestamptz
         WHERE id = ${id}::uuid AND status = 'PENDING'`;
    },
    async markCharge(id, chargeId, threeDsRequired) {
      await tx.$executeRaw`
        UPDATE purchase.payments
           SET gateway_charge_id = COALESCE(${chargeId}, gateway_charge_id),
               three_ds_required = ${threeDsRequired}, updated_at = now()
         WHERE id = ${id}::uuid AND status = 'PENDING'`;
    },
    async findPendingThreeDs(userId, courseId) {
      const rows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM purchase.payments
         WHERE user_id = ${userId}::uuid AND course_id = ${courseId}::uuid
           AND status = 'PENDING' AND three_ds_required = true`;
      return rows[0]?.id ?? null;
    },
    async claimThreeDs(id) {
      const n = await tx.$executeRaw`
        UPDATE purchase.payments SET three_ds_required = false, updated_at = now()
         WHERE id = ${id}::uuid AND status = 'PENDING' AND three_ds_required = true`;
      return n === 1;
    },
    async markCouponReleased(id) {
      await tx.$executeRaw`UPDATE purchase.payments SET coupon_released = true WHERE id = ${id}::uuid`;
    },
    async claimPendingIds(olderThan, limit) {
      const rows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM purchase.payments
         WHERE status = 'PENDING' AND created_at <= ${olderThan}::timestamptz
         ORDER BY created_at LIMIT ${limit} FOR UPDATE SKIP LOCKED`;
      return rows.map((r) => r.id);
    },
  };
}

function enrollmentWriter(tx: Client): EnrollmentWriter {
  return {
    async find(userId, courseId) {
      const rows = await tx.$queryRaw<EnrollmentRow[]>`
        SELECT * FROM purchase.enrollments WHERE user_id = ${userId}::uuid AND course_id = ${courseId}::uuid`;
      return rows[0] ? toEnrollment(rows[0]) : null;
    },
    async insert(e) {
      const n = await tx.$executeRaw`
        INSERT INTO purchase.enrollments (id, user_id, course_id, course_slug, type, payment_id, expires_at, created_at)
        VALUES (${e.id}::uuid, ${e.userId}::uuid, ${e.courseId}::uuid, ${e.courseSlug},
                ${e.type}::purchase."EnrollmentType", ${e.paymentId}::uuid, ${e.expiresAt}::timestamptz,
                ${e.createdAt}::timestamptz)
        ON CONFLICT (user_id, course_id) DO NOTHING`;
      return n === 1;
    },
    async claimExpired(now, limit) {
      const rows = await tx.$queryRaw<EnrollmentRow[]>`
        UPDATE purchase.enrollments SET expired_notified_at = ${now}::timestamptz
         WHERE id IN (
           SELECT id FROM purchase.enrollments
            WHERE type = 'FREE' AND expired_notified_at IS NULL AND expires_at <= ${now}::timestamptz
            ORDER BY expires_at LIMIT ${limit} FOR UPDATE SKIP LOCKED)
        RETURNING *`;
      return rows.map(toEnrollment);
    },
  };
}

function couponWriter(tx: Client): CouponWriter {
  return {
    async reserve(code, now) {
      const rows = await tx.$queryRaw<CouponRow[]>`
        UPDATE purchase.coupons SET used_count = used_count + 1
         WHERE code = ${code} AND active
           AND valid_from <= ${now}::timestamptz AND valid_until > ${now}::timestamptz
           AND used_count < max_uses
        RETURNING *`;
      if (rows[0]) return { ok: true as const, coupon: toCoupon(rows[0]) };
      const found = await tx.$queryRaw<
        CouponRow[]
      >`SELECT * FROM purchase.coupons WHERE code = ${code}`;
      if (!found[0]) return { ok: false as const, problem: 'COUPON_NOT_FOUND' };
      const problem = couponProblem(toCoupon(found[0]), now) ?? 'COUPON_EXHAUSTED';
      return { ok: false as const, problem };
    },
    async release(couponId) {
      await tx.$executeRaw`
        UPDATE purchase.coupons SET used_count = used_count - 1 WHERE id = ${couponId}::uuid AND used_count > 0`;
    },
    async insert(c) {
      const n = await tx.$executeRaw`
        INSERT INTO purchase.coupons (id, code, discount_pct, valid_from, valid_until, max_uses, used_count, active, created_by, created_at)
        VALUES (${c.id}::uuid, ${c.code}, ${c.discountPct}, ${c.validFrom}::timestamptz, ${c.validUntil}::timestamptz,
                ${c.maxUses}, 0, true, ${c.createdBy}::uuid, ${c.createdAt}::timestamptz)
        ON CONFLICT (code) DO NOTHING`;
      return n === 1 ? 'inserted' : 'duplicate';
    },
    async deactivate(id, by, now) {
      const rows = await tx.$queryRaw<CouponRow[]>`
        UPDATE purchase.coupons
           SET active = false, deactivated_at = COALESCE(deactivated_at, ${now}::timestamptz),
               deactivated_by = COALESCE(deactivated_by, ${by}::uuid)
         WHERE id = ${id}::uuid RETURNING *`;
      return rows[0] ? toCoupon(rows[0]) : null;
    },
  };
}

async function addEvents(tx: Client, events: DomainEvent[]) {
  if (events.length === 0) return;
  await tx.outbox.createMany({
    data: events.map((e) => ({ kind: 'event', payload: e as unknown as Prisma.InputJsonValue })),
  });
}

async function recordAudit(tx: Client, e: AuditEntry) {
  await tx.auditLog.create({
    data: {
      actorId: e.actorId,
      action: e.action,
      entity: e.entity,
      entityId: e.entityId,
      ...(e.data ? { data: e.data as Prisma.InputJsonValue } : {}),
    },
  });
}

function complaintWriter(tx: Client): ComplaintWriter {
  return {
    // La fila del año queda bloqueada hasta el fin de la transacción: correlativo sin huecos ni duplicados.
    nextSeq: async (year) => {
      const [row] = await tx.$queryRaw<Array<{ last: number }>>`
        INSERT INTO purchase.complaint_counters (year, last) VALUES (${year}, 1)
        ON CONFLICT (year) DO UPDATE SET last = purchase.complaint_counters.last + 1
        RETURNING last`;
      return row!.last;
    },
    insert: async (c: ComplaintRecord) => {
      await tx.complaint.create({
        data: {
          id: c.id,
          number: c.number,
          year: c.year,
          seq: c.seq,
          kind: c.kind,
          consumerName: c.consumerName,
          docType: c.docType,
          docNumber: c.docNumber,
          address: c.address,
          phone: c.phone,
          email: c.email,
          isMinor: c.isMinor,
          guardianName: c.guardianName,
          guardianDoc: c.guardianDoc,
          goodKind: c.goodKind,
          amountCents: c.amountCents,
          description: c.description,
          detail: c.detail,
          request: c.request,
          userId: c.userId,
          filedAt: c.filedAt,
          responseDueOn: new Date(`${c.responseDueOn}T00:00:00Z`),
        },
      });
    },
  };
}

/** Unidad de trabajo sobre el primario (ADR-016): pago, inscripción, cupón y outbox juntos. */
export class PrismaUnitOfWork implements UnitOfWork {
  constructor(private readonly db: PurchasePrismaClient) {}

  run<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.$transaction(
      async (ptx) =>
        fn({
          lockUserCourse: async (userId, courseId) => {
            await ptx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${userId + ':' + courseId}, 0))`;
          },
          payments: paymentWriter(ptx),
          enrollments: enrollmentWriter(ptx),
          coupons: couponWriter(ptx),
          audit: { record: (e) => recordAudit(ptx, e) },
          outbox: { add: (events) => addEvents(ptx, events) },
          complaints: complaintWriter(ptx),
          gatewayEvents: {
            register: async (eventId, paymentId, outcome) =>
              (await ptx.$executeRaw`
                INSERT INTO purchase.processed_gateway_events (event_id, payment_id, outcome)
                VALUES (${eventId}, ${paymentId}::uuid, ${outcome})
                ON CONFLICT DO NOTHING`) === 1,
          },
        }),
      { timeout: 20_000, maxWait: 10_000 },
    );
  }
}
