import { randomUUID } from 'node:crypto';
import {
  complaintNumber,
  limaYear,
  responseDeadline,
  validateComplaint,
  type ComplaintInput,
} from '../../domain/complaint.js';
import { DomainError } from '../../domain/errors.js';
import type {
  Clock,
  ComplaintReader,
  ComplaintRecord,
  RateLimiter,
  UnitOfWork,
} from '../ports/index.js';

/** Hoja del Libro de Reclamaciones tal como la ve el consumidor y la Dirección. */
export interface ComplaintView {
  id: string;
  number: string;
  kind: 'reclamo' | 'queja';
  consumer: {
    name: string;
    docType: string;
    docNumber: string;
    address: string;
    phone: string;
    email: string;
    isMinor: boolean;
    guardianName: string | null;
    guardianDoc: string | null;
  };
  good: { kind: 'product' | 'service'; amountCents: number | null; description: string };
  detail: string;
  request: string;
  filedAt: string;
  responseDueOn: string;
}

export const toComplaintView = (c: ComplaintRecord): ComplaintView => ({
  id: c.id,
  number: c.number,
  kind: c.kind,
  consumer: {
    name: c.consumerName,
    docType: c.docType,
    docNumber: c.docNumber,
    address: c.address,
    phone: c.phone,
    email: c.email,
    isMinor: c.isMinor,
    guardianName: c.guardianName,
    guardianDoc: c.guardianDoc,
  },
  good: { kind: c.goodKind, amountCents: c.amountCents, description: c.description },
  detail: c.detail,
  request: c.request,
  filedAt: c.filedAt.toISOString(),
  responseDueOn: c.responseDueOn,
});

const unavailable = () =>
  new DomainError(
    'SERVICE_UNAVAILABLE',
    'El servicio no está disponible temporalmente. Inténtalo de nuevo en unos segundos.',
  );

/**
 * Spec 018 (US2): registra un reclamo o una queja con número correlativo del año (asignado en la misma transacción,
 * sin huecos) y encola la copia por correo (`complaint.filed`). No exige cuenta; limita los envíos por IP.
 */
export class FileComplaintUseCase {
  constructor(
    private readonly d: {
      uow: UnitOfWork;
      clock: Clock;
      rateLimiter: RateLimiter;
      kick?: () => void;
      newId?: () => string;
    },
  ) {}

  async execute(input: {
    input: ComplaintInput;
    ip: string;
    userId: string | null;
    requestId: string;
  }): Promise<ComplaintView> {
    const v = validateComplaint(input.input);
    let limit;
    try {
      limit = await this.d.rateLimiter.hit(`ip:${input.ip}`, 'complaint');
    } catch {
      throw unavailable();
    }
    if (!limit.allowed) {
      throw new DomainError(
        'RATE_LIMITED',
        'Se enviaron demasiados reclamos desde tu conexión. Espera unos minutos e inténtalo de nuevo.',
        { retryAfterSeconds: limit.retryAfterSeconds },
      );
    }
    const now = this.d.clock.now();
    const year = limaYear(now);
    const record = await this.d.uow.run(async (tx) => {
      const seq = await tx.complaints.nextSeq(year);
      const c: ComplaintRecord = {
        id: (this.d.newId ?? randomUUID)(),
        number: complaintNumber(seq, year),
        year,
        seq,
        kind: v.kind,
        consumerName: v.consumer.name,
        docType: v.consumer.docType,
        docNumber: v.consumer.docNumber,
        address: v.consumer.address,
        phone: v.consumer.phone,
        email: v.consumer.email,
        isMinor: v.consumer.isMinor,
        guardianName: v.consumer.guardianName,
        guardianDoc: v.consumer.guardianDoc,
        goodKind: v.good.kind,
        amountCents: v.good.amountCents,
        description: v.good.description,
        detail: v.detail,
        request: v.request,
        userId: input.userId,
        filedAt: now,
        responseDueOn: responseDeadline(now),
      };
      await tx.complaints.insert(c);
      await tx.outbox.add([
        {
          type: 'complaint.filed',
          occurredAt: now.toISOString(),
          requestId: input.requestId,
          payload: {
            complaintId: c.id,
            number: c.number,
            kind: c.kind,
            email: c.email,
            name: c.consumerName,
            filedAt: now.toISOString(),
            responseDueOn: c.responseDueOn,
            // La copia por correo es la hoja completa.
            document: `${c.docType} ${c.docNumber}`,
            goodKind: c.goodKind,
            description: c.description,
            amountCents: c.amountCents,
            detail: c.detail,
            request: c.request,
          },
        },
      ]);
      return c;
    });
    this.d.kick?.();
    return toComplaintView(record);
  }
}

/** Spec 018 (US3): registro para la Dirección. */
export class ListComplaintsUseCase {
  constructor(private readonly d: { reader: ComplaintReader }) {}

  async execute(cursor: string | null, limit: number) {
    const page = await this.d.reader.listComplaints(cursor, limit);
    return { items: page.items.map(toComplaintView), nextCursor: page.nextCursor };
  }
}
