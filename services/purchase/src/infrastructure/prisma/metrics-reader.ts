import type { MetricsReader, PurchaseMetrics } from '../../application/ports/index.js';
import type { PurchasePrismaClient } from './client.js';

export class PrismaMetricsReader implements MetricsReader {
  constructor(private readonly db: PurchasePrismaClient) {}

  async summary(now: Date): Promise<PurchaseMetrics> {
    const week = new Date(now.getTime() - 7 * 86_400_000);
    const [enr, pay, coupons] = await Promise.all([
      this.db.$queryRaw<Array<{ total: bigint; last7d: bigint; paid: bigint; free: bigint }>>`
        SELECT count(*) AS total,
               count(*) FILTER (WHERE created_at >= ${week}::timestamptz) AS last7d,
               count(*) FILTER (WHERE type = 'PAID') AS paid,
               count(*) FILTER (WHERE type = 'FREE') AS free
          FROM purchase.enrollments`,
      this.db.$queryRaw<
        Array<{ paid: bigint; pending: bigint; rejected: bigint; revenue: bigint | null }>
      >`
        SELECT count(*) FILTER (WHERE status = 'PAID') AS paid,
               count(*) FILTER (WHERE status = 'PENDING') AS pending,
               count(*) FILTER (WHERE status IN ('REJECTED', 'EXPIRED')) AS rejected,
               sum(amount_cents) FILTER (WHERE status = 'PAID') AS revenue
          FROM purchase.payments`,
      this.db.$queryRaw<Array<{ n: bigint }>>`
        SELECT count(*) AS n FROM purchase.coupons
         WHERE active AND valid_until > ${now}::timestamptz AND used_count < max_uses`,
    ]);
    const e = enr[0];
    const p = pay[0];
    return {
      enrollments: {
        total: Number(e?.total ?? 0),
        last7d: Number(e?.last7d ?? 0),
        paid: Number(e?.paid ?? 0),
        free: Number(e?.free ?? 0),
      },
      payments: {
        paid: Number(p?.paid ?? 0),
        pending: Number(p?.pending ?? 0),
        rejected: Number(p?.rejected ?? 0),
      },
      revenueCents: Number(p?.revenue ?? 0),
      activeCoupons: Number(coupons[0]?.n ?? 0),
    };
  }
}
