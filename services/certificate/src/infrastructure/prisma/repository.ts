import { Prisma } from './generated/client.js';
import type {
  CertificateReader,
  CertificateRecord,
  DomainEvent,
  Tx,
  UnitOfWork,
} from '../../application/ports/index.js';
import type { CertificatePrismaClient } from './client.js';

interface Row {
  id: string;
  code: string;
  userId: string;
  courseId: string;
  userName: string;
  courseTitle: string;
  teacherName: string;
  completedAt: Date;
  issuedAt: Date;
  contentHash: string;
}

const toRecord = (r: Row): CertificateRecord => ({ ...r });

export class PrismaCertificateReader implements CertificateReader {
  constructor(private readonly db: CertificatePrismaClient) {}
  async findByCode(code: string) {
    const r = await this.db.certificate.findUnique({ where: { code } });
    return r ? toRecord(r) : null;
  }
  async findByUserCourse(userId: string, courseId: string) {
    const r = await this.db.certificate.findUnique({
      where: { userId_courseId: { userId, courseId } },
    });
    return r ? toRecord(r) : null;
  }
  async listByUser(userId: string) {
    return (
      await this.db.certificate.findMany({ where: { userId }, orderBy: { issuedAt: 'desc' } })
    ).map(toRecord);
  }
}

function txOf(c: Prisma.TransactionClient): Tx {
  return {
    async insert(rec) {
      // ON CONFLICT DO NOTHING: una violación de unicidad aborta la transacción de PostgreSQL.
      const n = await c.$executeRaw`
        INSERT INTO certificate.certificates
          (id, code, user_id, course_id, user_name, course_title, teacher_name, completed_at, issued_at, content_hash)
        VALUES (${rec.id}::uuid, ${rec.code}, ${rec.userId}::uuid, ${rec.courseId}::uuid, ${rec.userName},
                ${rec.courseTitle}, ${rec.teacherName}, ${rec.completedAt}::timestamptz,
                ${rec.issuedAt}::timestamptz, ${rec.contentHash})
        ON CONFLICT DO NOTHING`;
      if (n === 1) return 'inserted' as const;
      const exists = await c.certificate.findUnique({
        where: { userId_courseId: { userId: rec.userId, courseId: rec.courseId } },
        select: { id: true },
      });
      return exists ? ('user_course_exists' as const) : ('code_taken' as const);
    },
    outbox: {
      async add(events: DomainEvent[]) {
        if (events.length === 0) return;
        await c.outbox.createMany({
          data: events.map((e) => ({
            kind: 'event',
            payload: e as unknown as Prisma.InputJsonValue,
          })),
        });
      },
    },
  };
}

export class PrismaUnitOfWork implements UnitOfWork {
  constructor(private readonly db: CertificatePrismaClient) {}
  run<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.$transaction(async (ptx) => fn(txOf(ptx)), { timeout: 20_000, maxWait: 10_000 });
  }
}
