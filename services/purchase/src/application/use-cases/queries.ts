import { hasAccess } from '../../domain/enrollment.js';
import { DomainError } from '../../domain/errors.js';
import type { Clock, PurchaseReader } from '../ports/index.js';
import { toEnrollmentView, toPurchaseView } from '../views.js';

interface QueryDeps {
  reader: PurchaseReader;
  clock: Clock;
}

export class ListMyPurchasesUseCase {
  constructor(private readonly d: QueryDeps) {}
  async execute(userId: string, page: number, pageSize: number) {
    const r = await this.d.reader.listPayments(userId, page, pageSize);
    return { ...r, items: r.items.map(toPurchaseView) };
  }
}

export class GetMyPurchaseUseCase {
  constructor(private readonly d: QueryDeps) {}
  async execute(userId: string, id: string) {
    const p = await this.d.reader.getPayment(userId, id);
    if (!p) throw new DomainError('NOT_FOUND', 'La compra no existe');
    return toPurchaseView(p);
  }
}

export class ListMyEnrollmentsUseCase {
  constructor(private readonly d: QueryDeps) {}
  async execute(userId: string) {
    const now = this.d.clock.now();
    const items = await this.d.reader.listEnrollments(userId);
    return { items: items.map((e) => toEnrollmentView(e, now)) };
  }
}

export class GetMyAccessUseCase {
  constructor(private readonly d: QueryDeps) {}
  async execute(userId: string, courseId: string) {
    const e = await this.d.reader.findEnrollment(userId, courseId);
    if (!e) return { hasAccess: false, type: null, expiresAt: null };
    return {
      hasAccess: hasAccess(e, this.d.clock.now()),
      type: e.type,
      expiresAt: e.expiresAt ? e.expiresAt.toISOString() : null,
    };
  }
}
