import { DomainError } from '../../domain/errors.js';
import type { ApplicationFields, ApplicationStatus } from '../../domain/teacher-application.js';
import type {
  TeacherApplicationRecord,
  TeacherApplicationRepository,
} from '../../application/ports/teacher-application-repository.js';
import type { AuthPrismaClient, Clients } from './client.js';
import { encodeCursor, requireCursor } from './cursor.js';
import { toRecord } from './user-repository.js';

const isUniqueViolation = (e: unknown) =>
  typeof e === 'object' && e !== null && (e as { code?: string }).code === 'P2002';

type Row = Awaited<ReturnType<AuthPrismaClient['teacherApplication']['findUniqueOrThrow']>>;
const toApp = (r: Row): TeacherApplicationRecord => ({ ...r });

/** Spec 017 (data-model.md §1.1). En el primario: quien postula ve su solicitud enseguida. */
export class PrismaTeacherApplicationRepository implements TeacherApplicationRepository {
  constructor(private readonly db: Clients<AuthPrismaClient>) {}

  async create(userId: string, f: ApplicationFields, now: Date) {
    try {
      return toApp(
        await this.db.write.teacherApplication.create({ data: { userId, ...f, createdAt: now } }),
      );
    } catch (e) {
      // Índice único parcial `teacher_applications_one_pending`: dos envíos simultáneos.
      if (isUniqueViolation(e)) {
        throw new DomainError(
          'APPLICATION_PENDING',
          'Ya tienes una solicitud pendiente de revisión',
        );
      }
      throw e;
    }
  }

  async findById(id: string) {
    const r = await this.db.write.teacherApplication.findUnique({ where: { id } });
    return r ? toApp(r) : null;
  }

  async latestForUser(userId: string) {
    const r = await this.db.write.teacherApplication.findFirst({
      where: { userId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return r ? toApp(r) : null;
  }

  /** De la más antigua a la más reciente (FR-005); el cursor apunta a la última fila entregada. */
  async list(filter: { status: ApplicationStatus }, opts: { limit: number; cursor?: string }) {
    const cur = requireCursor(opts.cursor);
    const rows = await this.db.read.teacherApplication.findMany({
      where: {
        status: filter.status,
        ...(cur
          ? {
              OR: [{ createdAt: { gt: cur.t } }, { createdAt: cur.t, id: { gt: cur.id } }],
            }
          : {}),
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: opts.limit + 1,
      include: { user: { select: { id: true, name: true, email: true } } },
    });
    const page = rows.slice(0, opts.limit);
    const last = page.at(-1);
    return {
      items: page.map(({ user, ...r }) => ({ ...toApp(r as Row), user })),
      nextCursor: rows.length > opts.limit && last ? encodeCursor(last) : null,
    };
  }

  async approve(id: string, decidedBy: string, now: Date) {
    return this.db.write.$transaction(async (tx) => {
      // Decisión única: de dos decisiones simultáneas solo una actualiza la fila (FR-007).
      const { count } = await tx.teacherApplication.updateMany({
        where: { id, status: 'pending' },
        data: { status: 'approved', decidedBy, decidedAt: now },
      });
      if (count === 0) return null;
      const app = await tx.teacherApplication.findUniqueOrThrow({ where: { id } });
      let user = await tx.user.findUniqueOrThrow({ where: { id: app.userId } });
      if (user.role !== 'teacher') {
        const fromRole = user.role;
        user = await tx.user.update({ where: { id: user.id }, data: { role: 'teacher' } });
        await tx.roleChange.create({
          data: {
            targetUserId: user.id,
            changedBy: decidedBy,
            fromRole,
            toRole: 'teacher',
            source: 'application',
            createdAt: now,
          },
        });
      }
      return { application: toApp(app), user: toRecord(user) };
    });
  }

  async reject(id: string, reason: string, decidedBy: string, now: Date) {
    const { count } = await this.db.write.teacherApplication.updateMany({
      where: { id, status: 'pending' },
      data: { status: 'rejected', rejectionReason: reason, decidedBy, decidedAt: now },
    });
    return count === 0 ? null : this.findById(id);
  }
}
