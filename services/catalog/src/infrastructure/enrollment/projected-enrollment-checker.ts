import type { EnrollmentChecker } from '../../application/ports/enrollment-checker.js';
import type { Clock } from '../../application/ports/clock.js';
import type { CatalogPrismaClient } from '../prisma/client.js';
import type { ReadExecutor } from '../prisma/read-executor.js';

/**
 * Proyección de las inscripciones del módulo de compra (`catalog.enrollments`, alimentada por
 * `PurchaseEventsConsumer`). Una inscripción gratuita vencida deja de contar al llegar `expires_at`,
 * aunque el evento de vencimiento aún no haya llegado.
 */
export class ProjectedEnrollmentChecker implements EnrollmentChecker {
  constructor(
    private readonly reads: ReadExecutor<CatalogPrismaClient>,
    private readonly clock: Clock,
  ) {}

  isEnrolled(userId: string, courseId: string): Promise<boolean> {
    const now = this.clock.now();
    return this.reads.run(async (db) => {
      const rows = await db.$queryRaw<Array<{ ok: number }>>`
        SELECT 1 AS ok FROM catalog.enrollments
         WHERE user_id = ${userId}::uuid AND course_id = ${courseId}::uuid
           AND (expires_at IS NULL OR expires_at > ${now}::timestamptz)
         LIMIT 1`;
      return rows.length > 0;
    });
  }

  hasEnrollments(courseId: string): Promise<boolean> {
    const now = this.clock.now();
    return this.reads.run(async (db) => {
      const rows = await db.$queryRaw<Array<{ ok: number }>>`
        SELECT 1 AS ok FROM catalog.enrollments
         WHERE course_id = ${courseId}::uuid AND (expires_at IS NULL OR expires_at > ${now}::timestamptz)
         LIMIT 1`;
      return rows.length > 0;
    });
  }
}
