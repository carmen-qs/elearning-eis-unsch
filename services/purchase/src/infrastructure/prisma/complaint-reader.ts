import type { ComplaintReader, ComplaintRecord } from '../../application/ports/index.js';
import type { PurchasePrismaClient } from './client.js';

type Row = Awaited<ReturnType<PurchasePrismaClient['complaint']['findFirstOrThrow']>>;

const toRecord = (r: Row): ComplaintRecord => ({
  id: r.id,
  number: r.number,
  year: r.year,
  seq: r.seq,
  kind: r.kind as ComplaintRecord['kind'],
  consumerName: r.consumerName,
  docType: r.docType as ComplaintRecord['docType'],
  docNumber: r.docNumber,
  address: r.address,
  phone: r.phone,
  email: r.email,
  isMinor: r.isMinor,
  guardianName: r.guardianName,
  guardianDoc: r.guardianDoc,
  goodKind: r.goodKind as ComplaintRecord['goodKind'],
  amountCents: r.amountCents,
  description: r.description,
  detail: r.detail,
  request: r.request,
  userId: r.userId,
  filedAt: r.filedAt,
  responseDueOn: r.responseDueOn.toISOString().slice(0, 10),
});

/** Spec 018 (US3): el registro del Libro de Reclamaciones, del más reciente al más antiguo. */
export class PrismaComplaintReader implements ComplaintReader {
  constructor(private readonly db: PurchasePrismaClient) {}

  async listComplaints(cursor: string | null, limit: number) {
    const after = cursor
      ? await this.db.complaint.findUnique({
          where: { id: cursor },
          select: { year: true, seq: true },
        })
      : null;
    const rows = await this.db.complaint.findMany({
      where: after
        ? {
            OR: [{ year: { lt: after.year } }, { year: after.year, seq: { lt: after.seq } }],
          }
        : {},
      orderBy: [{ year: 'desc' }, { seq: 'desc' }],
      take: limit + 1,
    });
    const items = rows.slice(0, limit).map(toRecord);
    return { items, nextCursor: rows.length > limit ? items.at(-1)!.id : null };
  }
}
