import type { Prisma } from './generated/client.js';
import type { CourseRecord } from '../../application/ports/course-repository.js';
import type { Review } from '../../domain/review.js';
import type { Submission } from '../../domain/submission.js';
import {
  draftContentFromJson,
  draftContentToJson,
  termsFromDto,
  termsToDto,
  type DraftContentJson,
} from '../../application/managed-course-view.js';
import { isDraftContent } from '../../domain/submission.js';
import type { ProposedTermsDto } from '../../application/ports/course-dtos.js';

export const courseInclude = {
  category: { select: { id: true, slug: true, name: true, description: true } },
} satisfies Prisma.CourseInclude;

export type CourseRow = Prisma.CourseGetPayload<{ include: typeof courseInclude }>;

export function toCourseRecord(c: CourseRow): CourseRecord {
  return {
    id: c.id,
    slug: c.slug,
    title: c.title,
    description: c.description,
    category: c.category,
    teacherId: c.teacherId,
    teacherName: c.teacherName,
    status: c.status,
    version: c.version,
    rejectionReason: c.rejectionReason,
    publishedAt: c.publishedAt,
    modality: c.modality,
    priceCents: c.priceCents,
    accessStart: c.accessStart,
    accessEnd: c.accessEnd,
    minProgressPct: c.minProgressPct,
    durationSeconds: c.durationSeconds,
    lessonCount: c.lessonCount,
    ratingSum: c.ratingSum,
    ratingCount: c.ratingCount,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}

type SubmissionRow = Prisma.SubmissionGetPayload<object>;

export function toSubmission(s: SubmissionRow): Submission {
  return {
    id: s.id,
    courseId: s.courseId,
    kind: s.kind,
    status: s.status,
    proposed: !s.proposed
      ? null
      : typeof s.proposed === 'object' && 'sections' in (s.proposed as object)
        ? draftContentFromJson(s.proposed as unknown as DraftContentJson)
        : termsFromDto(s.proposed as unknown as ProposedTermsDto),
    submittedBy: s.submittedBy,
    submittedAt: s.submittedAt,
    decidedBy: s.decidedBy,
    decidedAt: s.decidedAt,
    reason: s.reason,
  };
}

export const proposedJson = (s: Submission): Prisma.InputJsonValue | undefined =>
  !s.proposed
    ? undefined
    : ((isDraftContent(s.proposed)
        ? draftContentToJson(s.proposed)
        : termsToDto(s.proposed)) as unknown as Prisma.InputJsonValue);

export function toReview(r: Prisma.ReviewGetPayload<object>): Review {
  return {
    id: r.id,
    courseId: r.courseId,
    studentId: r.studentId,
    authorName: r.authorName,
    rating: r.rating,
    comment: r.comment,
    createdAt: r.createdAt,
    editedAt: r.editedAt,
    hiddenAt: r.hiddenAt,
    hiddenBy: r.hiddenBy,
    hiddenReason: r.hiddenReason,
  };
}
