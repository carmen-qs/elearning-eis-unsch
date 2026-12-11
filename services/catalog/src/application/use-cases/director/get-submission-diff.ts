import { diffCourse, type CourseDiff } from '../../../domain/course-diff.js';
import { DomainError } from '../../../domain/errors.js';
import { isDraftContent } from '../../../domain/submission.js';
import { liveContent } from '../teacher/live-draft.js';
import type { DirectorDeps } from './deps.js';

/** Spec 017 (FR-036): qué cambia un envío de cambios respecto de lo publicado. */
export async function getSubmissionDiff(
  deps: DirectorDeps,
  input: { submissionId: string },
): Promise<CourseDiff> {
  return deps.uow.run(async (tx) => {
    const submission = await tx.submissions.findById(input.submissionId);
    if (!submission || !isDraftContent(submission.proposed)) {
      throw new DomainError('NOT_FOUND', 'El envío no existe o no trae una versión en borrador');
    }
    const course = await tx.courses.lock(submission.courseId);
    if (!course) throw new DomainError('NOT_FOUND', 'El curso del envío no existe');
    const diff = diffCourse(
      liveContent(course, await tx.courses.syllabusOf(course.id)),
      submission.proposed,
    );
    // La Dirección lee nombres de categoría, no ids.
    const name = async (id: unknown) =>
      typeof id === 'string' ? ((await tx.categories.findById(id))?.name ?? id) : id;
    for (const f of diff.fields) {
      if (f.field !== 'categoryId') continue;
      f.field = 'category';
      f.before = await name(f.before);
      f.after = await name(f.after);
    }
    return diff;
  });
}
