import { Prisma } from './generated/client.js';
import type { Page, PurchaseReader } from '../../application/ports/index.js';
import type { PurchasePrismaClient } from './client.js';
import { toCoupon, toEnrollment, toPayment } from './unit-of-work.js';

const PAYMENT_SELECT = Prisma.sql`
  SELECT p.*, c.code AS coupon_code
    FROM purchase.payments p LEFT JOIN purchase.coupons c ON c.id = p.coupon_id`;

export class PrismaPurchaseReader implements PurchaseReader {
  constructor(private readonly db: PurchasePrismaClient) {}

  async listPayments(userId: string, page: number, pageSize: number) {
    const [rows, total] = await Promise.all([
      this.db.$queryRaw<Parameters<typeof toPayment>[0][]>`
        ${PAYMENT_SELECT} WHERE p.user_id = ${userId}::uuid
         ORDER BY p.created_at DESC, p.id DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      this.db.payment.count({ where: { userId } }),
    ]);
    return { items: rows.map(toPayment), page, pageSize, total };
  }

  async getPayment(userId: string, id: string) {
    const rows = await this.db.$queryRaw<Parameters<typeof toPayment>[0][]>`
      ${PAYMENT_SELECT} WHERE p.id = ${id}::uuid AND p.user_id = ${userId}::uuid`;
    return rows[0] ? toPayment(rows[0]) : null;
  }

  async getPaymentById(id: string) {
    const rows = await this.db.$queryRaw<Parameters<typeof toPayment>[0][]>`
      ${PAYMENT_SELECT} WHERE p.id = ${id}::uuid`;
    return rows[0] ? toPayment(rows[0]) : null;
  }

  async hasProcessedGatewayEvent(eventId: string) {
    const rows = await this.db.$queryRaw<Array<{ one: number }>>`
      SELECT 1 AS one FROM purchase.processed_gateway_events WHERE event_id = ${eventId}`;
    return rows.length > 0;
  }

  async listEnrollments(userId: string) {
    const rows = await this.db.$queryRaw<Parameters<typeof toEnrollment>[0][]>`
      SELECT * FROM purchase.enrollments WHERE user_id = ${userId}::uuid ORDER BY created_at DESC, id DESC`;
    return rows.map(toEnrollment);
  }

  async findEnrollment(userId: string, courseId: string) {
    const rows = await this.db.$queryRaw<Parameters<typeof toEnrollment>[0][]>`
      SELECT * FROM purchase.enrollments WHERE user_id = ${userId}::uuid AND course_id = ${courseId}::uuid`;
    return rows[0] ? toEnrollment(rows[0]) : null;
  }

  async listCoupons(page: number, pageSize: number): Promise<Page<ReturnType<typeof toCoupon>>> {
    const [rows, total] = await Promise.all([
      this.db.$queryRaw<Parameters<typeof toCoupon>[0][]>`
        SELECT * FROM purchase.coupons ORDER BY created_at DESC, id DESC
         LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      this.db.coupon.count(),
    ]);
    return { items: rows.map(toCoupon), page, pageSize, total };
  }

  async findCouponByCode(code: string) {
    const rows = await this.db.$queryRaw<Parameters<typeof toCoupon>[0][]>`
      SELECT * FROM purchase.coupons WHERE code = ${code}`;
    return rows[0] ? toCoupon(rows[0]) : null;
  }
}
