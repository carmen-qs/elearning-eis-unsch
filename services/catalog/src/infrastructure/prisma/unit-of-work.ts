import { Prisma } from './generated/client.js';
import type { PrismaClient } from './generated/client.js';
import type {
  ReviewWriter,
  CategoryWriter,
  CourseWriter,
  CoursePatch,
  SubmissionWriter,
  SyllabusSection,
  Tx,
  UnitOfWork,
} from '../../application/ports/course-repository.js';
import { DomainError } from '../../domain/errors.js';
import { PrismaOutbox } from '../outbox/prisma-outbox.js';
import { PrismaAuditLog } from './audit-log.js';
import type { CatalogPrismaClient, Clients } from './client.js';
import { isUniqueViolation } from './errors.js';
import { courseInclude, proposedJson, toCourseRecord, toReview, toSubmission } from './mappers.js';
import type { CourseDraftWriter } from '../../application/ports/course-repository.js';
import {
  draftContentFromJson,
  draftContentToJson,
  type DraftContentJson,
} from '../../application/managed-course-view.js';

type Client = Prisma.TransactionClient;

function courseWriter(tx: Client): CourseWriter {
  return {
    async insert(c) {
      try {
        await tx.course.create({
          data: {
            id: c.id,
            slug: c.slug,
            title: c.title,
            description: c.description,
            categoryId: c.categoryId,
            teacherId: c.teacherId,
            teacherName: c.teacherName,
            status: 'draft',
            modality: c.terms.modality,
            priceCents: c.terms.priceCents,
            accessStart: c.terms.accessStart,
            accessEnd: c.terms.accessEnd,
            minProgressPct: c.terms.minProgressPct,
          },
        });
      } catch (err) {
        if (isUniqueViolation(err, 'slug'))
          throw new DomainError('SLUG_TAKEN', 'El identificador del curso ya existe');
        throw err;
      }
    },

    async lock(courseId) {
      // `FOR UPDATE` serializa las ediciones del mismo curso (junto con la versión optimista).
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM catalog.courses WHERE id = ${courseId}::uuid FOR UPDATE`;
      if (locked.length === 0) return null;
      const row = await tx.course.findUnique({ where: { id: courseId }, include: courseInclude });
      return row ? toCourseRecord(row) : null;
    },

    async update(courseId, expectedVersion, patch: CoursePatch, now) {
      const { terms, ...rest } = patch;
      const r = await tx.course.updateMany({
        where: { id: courseId, version: expectedVersion },
        data: {
          ...rest,
          ...(terms
            ? {
                modality: terms.modality,
                priceCents: terms.priceCents,
                accessStart: terms.accessStart,
                accessEnd: terms.accessEnd,
                minProgressPct: terms.minProgressPct,
              }
            : {}),
          version: { increment: 1 },
          updatedAt: now,
        },
      });
      return r.count === 1;
    },

    async syllabusOf(courseId) {
      const sections = await tx.section.findMany({
        where: { courseId },
        orderBy: { position: 'asc' },
        include: { lessons: { orderBy: { position: 'asc' } } },
      });
      return sections.map((s) => ({
        id: s.id,
        title: s.title,
        lessons: s.lessons.map((l) => ({
          id: l.id,
          title: l.title,
          durationSeconds: l.durationSeconds,
          videoId: l.streamVideoUid,
        })),
      }));
    },

    async setLessonVideos(courseId, videos) {
      for (const v of videos) {
        await tx.lesson.updateMany({
          where: { id: v.lessonId, courseId },
          data: { streamVideoUid: v.videoId },
        });
      }
    },

    async replaceSyllabus(courseId, sections: SyllabusSection[]) {
      // Los únicos (course_id, position) y (section_id, position) son DEFERRABLE: dentro de la
      // transacción se pueden reordenar sin choques intermedios.
      const existingSections = new Set(
        (await tx.section.findMany({ where: { courseId }, select: { id: true } })).map((s) => s.id),
      );
      const existingLessons = new Set(
        (await tx.lesson.findMany({ where: { courseId }, select: { id: true } })).map((l) => l.id),
      );
      const keepSections = new Set(sections.map((s) => s.id));
      const keepLessons = new Set(sections.flatMap((s) => s.lessons.map((l) => l.id)));

      for (const [i, s] of sections.entries()) {
        if (existingSections.has(s.id)) {
          await tx.section.update({
            where: { id: s.id },
            data: { title: s.title, position: i + 1 },
          });
        } else {
          await tx.section.create({
            data: { id: s.id, courseId, title: s.title, position: i + 1 },
          });
        }
      }
      for (const s of sections) {
        for (const [j, l] of s.lessons.entries()) {
          const data = {
            sectionId: s.id,
            title: l.title,
            durationSeconds: l.durationSeconds,
            position: j + 1,
          };
          if (existingLessons.has(l.id)) await tx.lesson.update({ where: { id: l.id }, data });
          else await tx.lesson.create({ data: { id: l.id, courseId, ...data } });
        }
      }
      // Primero las clases eliminadas y luego las secciones: nada que se haya movido se borra en cascada.
      const dropLessons = [...existingLessons].filter((id) => !keepLessons.has(id));
      if (dropLessons.length > 0)
        await tx.lesson.deleteMany({ where: { id: { in: dropLessons } } });
      const dropSections = [...existingSections].filter((id) => !keepSections.has(id));
      if (dropSections.length > 0)
        await tx.section.deleteMany({ where: { id: { in: dropSections } } });
    },
  };
}

function draftWriter(tx: Client): CourseDraftWriter {
  return {
    async lock(courseId) {
      const locked = await tx.$queryRaw<Array<{ course_id: string }>>`
        SELECT course_id FROM catalog.course_drafts WHERE course_id = ${courseId}::uuid FOR UPDATE`;
      if (locked.length === 0) return null;
      const d = await tx.courseDraft.findUnique({ where: { courseId } });
      return d
        ? {
            courseId: d.courseId,
            content: draftContentFromJson(d.content as unknown as DraftContentJson),
            status: d.status,
            baseVersion: d.baseVersion,
            lastRejectionReason: d.lastRejectionReason,
            createdBy: d.createdBy,
            updatedAt: d.updatedAt,
          }
        : null;
    },
    async save(d) {
      const data = {
        content: draftContentToJson(d.content) as unknown as Prisma.InputJsonValue,
        status: d.status,
        baseVersion: d.baseVersion,
        lastRejectionReason: d.lastRejectionReason,
        createdBy: d.createdBy,
      };
      await tx.courseDraft.upsert({
        where: { courseId: d.courseId },
        create: { courseId: d.courseId, ...data },
        update: data,
      });
    },
    async remove(courseId) {
      await tx.courseDraft.deleteMany({ where: { courseId } });
    },
    async hasPendingVideos(courseId) {
      const n = await tx.lessonVideo.count({
        where: { courseId, status: { in: ['uploading', 'processing'] } },
      });
      return n > 0;
    },
    async promoteVideos(ids) {
      if (ids.length > 0)
        await tx.lessonVideo.updateMany({ where: { id: { in: ids } }, data: { staged: false } });
    },
    async dropVideos(ids) {
      if (ids.length > 0) await tx.lessonVideo.deleteMany({ where: { id: { in: ids } } });
    },
  };
}

function submissionWriter(tx: Client): SubmissionWriter {
  return {
    async insert(s) {
      const proposed = proposedJson(s);
      try {
        await tx.submission.create({
          data: {
            id: s.id,
            courseId: s.courseId,
            kind: s.kind,
            status: s.status,
            ...(proposed !== undefined ? { proposed } : {}),
            submittedBy: s.submittedBy,
            submittedAt: s.submittedAt,
          },
        });
      } catch (err) {
        if (isUniqueViolation(err, 'submissions_one_pending_per_course')) {
          throw new DomainError(
            'CHANGE_ALREADY_PENDING',
            'Ya hay una revisión pendiente para este curso',
          );
        }
        throw err;
      }
    },
    async findPending(courseId) {
      const row = await tx.submission.findFirst({ where: { courseId, status: 'pending' } });
      return row ? toSubmission(row) : null;
    },
    async findById(id) {
      const row = await tx.submission.findUnique({ where: { id } });
      return row ? toSubmission(row) : null;
    },
    async lock(id) {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM catalog.submissions WHERE id = ${id}::uuid FOR UPDATE`;
      if (locked.length === 0) return null;
      const row = await tx.submission.findUnique({ where: { id } });
      return row ? toSubmission(row) : null;
    },
    async decide(id, d) {
      await tx.submission.update({
        where: { id },
        data: {
          status: d.status,
          decidedBy: d.decidedBy,
          decidedAt: d.decidedAt,
          reason: d.reason ?? null,
        },
      });
    },
  };
}

function reviewWriter(tx: Client): ReviewWriter {
  return {
    async insert(r) {
      try {
        await tx.review.create({
          data: {
            id: r.id,
            courseId: r.courseId,
            studentId: r.studentId,
            authorName: r.authorName,
            rating: r.rating,
            comment: r.comment,
            createdAt: r.createdAt,
          },
        });
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw new DomainError(
            'REVIEW_EXISTS',
            'Ya reseñaste este curso: edita tu reseña existente',
          );
        }
        throw err;
      }
    },
    async lockMine(courseId, studentId) {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM catalog.reviews
         WHERE course_id = ${courseId}::uuid AND student_id = ${studentId}::uuid FOR UPDATE`;
      const first = locked[0];
      if (!first) return null;
      const row = await tx.review.findUnique({ where: { id: first.id } });
      return row ? toReview(row) : null;
    },
    async lockById(id) {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM catalog.reviews WHERE id = ${id}::uuid FOR UPDATE`;
      if (locked.length === 0) return null;
      const row = await tx.review.findUnique({ where: { id } });
      return row ? toReview(row) : null;
    },
    async update(id, patch) {
      await tx.review.update({ where: { id }, data: patch });
    },
    async adjustRating(courseId, d) {
      // Incremento atómico (sin leer y reescribir): reseñas simultáneas no pierden actualizaciones.
      await tx.$executeRaw`
        UPDATE catalog.courses
           SET rating_sum = rating_sum + ${d.sum}, rating_count = rating_count + ${d.count}
         WHERE id = ${courseId}::uuid`;
    },
  };
}

function categoryWriter(tx: Client): CategoryWriter {
  return {
    async findById(id) {
      return tx.category.findUnique({
        where: { id },
        select: { id: true, slug: true, name: true, description: true },
      });
    },
    async insert(c) {
      try {
        await tx.category.create({ data: c });
      } catch (err) {
        if (isUniqueViolation(err))
          throw new DomainError('CONFLICT', 'Ya existe una categoría con ese nombre');
        throw err;
      }
    },
    async update(id, patch) {
      try {
        await tx.category.update({ where: { id }, data: patch });
      } catch (err) {
        if (isUniqueViolation(err))
          throw new DomainError('CONFLICT', 'Ya existe una categoría con ese nombre');
        throw err;
      }
    },
  };
}

/**
 * Unidad de trabajo sobre el **primario**: todo lo que hace un caso de uso (curso, revisión,
 * auditoría y filas del outbox) se confirma o se revierte junto (ADR-016, FR-030).
 */
export class PrismaUnitOfWork implements UnitOfWork {
  private readonly audit: PrismaAuditLog;
  private readonly outbox: PrismaOutbox;

  constructor(private readonly db: Clients<CatalogPrismaClient>) {
    this.audit = new PrismaAuditLog(db);
    this.outbox = new PrismaOutbox(db);
  }

  run<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return (this.db.write as PrismaClient).$transaction(
      async (ptx) =>
        fn({
          courses: courseWriter(ptx),
          submissions: submissionWriter(ptx),
          categories: categoryWriter(ptx),
          reviews: reviewWriter(ptx),
          drafts: draftWriter(ptx),
          audit: { record: (e) => this.audit.record(e, ptx) },
          outbox: { add: (entries) => this.outbox.add(entries, ptx) },
        }),
      { timeout: 20_000, maxWait: 10_000 },
    );
  }
}
