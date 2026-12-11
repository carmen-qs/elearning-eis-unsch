import type { Prisma } from './generated/client.js';
import {
  buildManagedCourse,
  draftContentFromJson,
  submissionToDto,
  type DraftContentJson,
} from '../../application/managed-course-view.js';
import { decodeCursor, encodeCursor } from '../../application/cursor.js';
import type { CourseReader, Page } from '../../application/ports/course-repository.js';
import type {
  ManagedCourseSummaryDto,
  SubmissionDto,
} from '../../application/ports/course-dtos.js';
import type { CourseStatus } from '../../domain/course.js';
import type { AuditFilter, AuditItemDto } from '../../application/ports/course-dtos.js';
import type { Submission } from '../../domain/submission.js';
import type { CatalogPrismaClient, Clients } from './client.js';
import { courseInclude, toCourseRecord, toReview, toSubmission } from './mappers.js';
import type { CourseRef } from '../../application/ports/course-repository.js';

/** Lecturas de gestión del docente y de la Dirección: siempre del **primario** (sin retardo de réplica). */
export class PrismaCourseReader implements CourseReader {
  constructor(private readonly db: Clients<CatalogPrismaClient>) {}

  private async ref(where: Prisma.CourseWhereUniqueInput): Promise<CourseRef | null> {
    const c = await this.db.write.course.findUnique({
      where,
      select: {
        id: true,
        slug: true,
        status: true,
        teacherId: true,
        category: { select: { id: true, slug: true, name: true, description: true } },
      },
    });
    return c;
  }

  courseRefBySlug(slug: string) {
    return this.ref({ slug });
  }

  courseRefById(id: string) {
    return this.ref({ id });
  }

  async findReview(courseId: string, studentId: string) {
    const row = await this.db.write.review.findUnique({
      where: { courseId_studentId: { courseId, studentId } },
    });
    return row ? toReview(row) : null;
  }

  async getManaged(
    courseId: string,
    opts: { includeHistory?: boolean; overlayDraft?: boolean } = {},
  ) {
    const row = await this.db.write.course.findUnique({
      where: { id: courseId },
      include: {
        ...courseInclude,
        sections: {
          orderBy: { position: 'asc' },
          include: { lessons: { orderBy: { position: 'asc' } } },
        },
        submissions: { orderBy: { submittedAt: 'asc' } },
        draft: true,
      },
    });
    if (!row) return null;
    const overlay = opts.overlayDraft !== false;
    const draft = row.draft
      ? {
          courseId: row.draft.courseId,
          content: draftContentFromJson(row.draft.content as unknown as DraftContentJson),
          status: row.draft.status,
          baseVersion: row.draft.baseVersion,
          lastRejectionReason: row.draft.lastRejectionReason,
          createdBy: row.draft.createdBy,
          updatedAt: row.draft.updatedAt,
        }
      : null;
    const draftCategory =
      draft && overlay && draft.content.categoryId !== row.category.id
        ? await this.db.write.category.findUnique({
            where: { id: draft.content.categoryId },
            select: { id: true, slug: true, name: true, description: true },
          })
        : null;
    return buildManagedCourse({
      draft: draft ? { draft, category: draftCategory ?? row.category, overlay } : undefined,
      course: toCourseRecord(row),
      sections: row.sections.map((s) => ({
        id: s.id,
        title: s.title,
        lessons: s.lessons.map((l) => ({
          id: l.id,
          title: l.title,
          durationSeconds: l.durationSeconds,
        })),
      })),
      submissions: row.submissions.map(toSubmission),
      includeHistory: opts.includeHistory,
      lessonsWithoutVideo:
        draft && overlay
          ? draft.content.sections.reduce(
              (n, s) => n + s.lessons.filter((l) => l.videoId === null).length,
              0,
            )
          : row.sections.reduce(
              (n, s) => n + s.lessons.filter((l) => l.streamVideoUid === null).length,
              0,
            ),
    });
  }

  async listByTeacher(
    teacherId: string,
    opts: { status?: CourseStatus; cursor?: string; limit: number },
  ): Promise<Page<ManagedCourseSummaryDto>> {
    const page = await this.listWhere({ teacherId }, opts, false);
    return page;
  }

  async listAudit(
    f: AuditFilter,
    opts: { cursor?: string; limit: number },
  ): Promise<Page<AuditItemDto>> {
    const rows = await this.db.read.$queryRawUnsafe<
      Array<{
        id: bigint;
        action: string;
        actor_id: string;
        course_id: string | null;
        title: string | null;
        before: unknown;
        after: unknown;
        created_at: Date;
      }>
    >(
      `SELECT a.id, a.action, a.actor_id::text, a.course_id::text, c.title, a.before, a.after, a.created_at
         FROM catalog.audit_log a
         LEFT JOIN catalog.courses c ON c.id = a.course_id
        WHERE ($1::uuid IS NULL OR a.course_id = $1::uuid)
          AND ($2::uuid IS NULL OR a.actor_id = $2::uuid)
          AND ($3::text IS NULL OR a.action = $3)
          AND ($4::uuid IS NULL OR c.teacher_id = $4::uuid
               OR a.before->>'teacherId' = $4::text OR a.after->>'teacherId' = $4::text)
          AND ($5::bigint IS NULL OR a.id < $5::bigint)
        ORDER BY a.id DESC
        LIMIT $6`,
      f.courseId ?? null,
      f.actorId ?? null,
      f.action ?? null,
      f.teacherId ?? null,
      opts.cursor ?? null,
      opts.limit + 1,
    );
    const page = rows.slice(0, opts.limit);
    return {
      items: page.map((r) => ({
        id: String(r.id),
        action: r.action,
        actorId: r.actor_id,
        courseId: r.course_id,
        courseTitle: r.title,
        before: r.before ?? null,
        after: r.after ?? null,
        createdAt: r.created_at.toISOString(),
      })),
      nextCursor: rows.length > opts.limit ? String(page.at(-1)!.id) : null,
    };
  }

  async listManaged(opts: {
    status?: CourseStatus;
    q?: string;
    cursor?: string;
    limit: number;
  }): Promise<Page<ManagedCourseSummaryDto>> {
    const where: Prisma.CourseWhereInput = opts.q
      ? {
          OR: [
            { title: { contains: opts.q, mode: 'insensitive' } },
            { teacherName: { contains: opts.q, mode: 'insensitive' } },
          ],
        }
      : {};
    return this.listWhere(where, opts, true);
  }

  private async listWhere(
    base: Prisma.CourseWhereInput,
    opts: { status?: CourseStatus; cursor?: string; limit: number },
    withTeacher: boolean,
  ): Promise<Page<ManagedCourseSummaryDto>> {
    const where: Prisma.CourseWhereInput = {
      AND: [base, opts.status ? { status: opts.status } : {}],
    };
    if (opts.cursor) {
      const k = decodeCursor(opts.cursor);
      const t = new Date(k.t);
      where.OR = [{ updatedAt: { lt: t } }, { updatedAt: t, id: { lt: k.i } }];
    }
    const rows = await this.db.write.course.findMany({
      where,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: opts.limit + 1,
      select: {
        id: true,
        slug: true,
        title: true,
        status: true,
        version: true,
        rejectionReason: true,
        updatedAt: true,
        teacherId: true,
        teacherName: true,
        submissions: { where: { status: 'pending', kind: 'change' }, select: { id: true } },
      },
    });
    const page = rows.slice(0, opts.limit);
    const last = page[page.length - 1];
    return {
      items: page.map((c) => ({
        id: c.id,
        slug: c.slug,
        title: c.title,
        status: c.status,
        version: c.version,
        rejectionReason: c.rejectionReason,
        hasPendingChange: c.submissions.length > 0,
        updatedAt: c.updatedAt.toISOString(),
        ...(withTeacher ? { teacher: { id: c.teacherId, name: c.teacherName } } : {}),
      })),
      nextCursor:
        rows.length > opts.limit && last
          ? encodeCursor({ t: last.updatedAt.toISOString(), i: last.id })
          : null,
    };
  }

  async listSubmissions(opts: {
    status: Submission['status'];
    cursor?: string;
    limit: number;
  }): Promise<Page<SubmissionDto>> {
    const where: Prisma.SubmissionWhereInput = { status: opts.status };
    if (opts.cursor) {
      const k = decodeCursor(opts.cursor);
      const t = new Date(k.t);
      where.OR = [{ submittedAt: { gt: t } }, { submittedAt: t, id: { gt: k.i } }];
    }
    const rows = await this.db.write.submission.findMany({
      where,
      // La bandeja de la Dirección: los más antiguos primero.
      orderBy: [{ submittedAt: 'asc' }, { id: 'asc' }],
      take: opts.limit + 1,
      include: {
        course: {
          select: {
            title: true,
            teacherName: true,
            // Spec 015 (FR-028): clases sin video listo
            _count: { select: { lessons: { where: { streamVideoUid: null } } } },
          },
        },
      },
    });
    const page = rows.slice(0, opts.limit);
    const last = page[page.length - 1];
    return {
      items: page.map((s) =>
        submissionToDto(toSubmission(s), {
          courseTitle: s.course.title,
          teacherName: s.course.teacherName,
          lessonsWithoutVideo: s.course._count.lessons,
        }),
      ),
      nextCursor:
        rows.length > opts.limit && last
          ? encodeCursor({ t: last.submittedAt.toISOString(), i: last.id })
          : null,
    };
  }
}
