import { assertCanSubmit, missingForSubmission } from '../../../domain/course.js';
import { DomainError } from '../../../domain/errors.js';
import type { ManagedCourseDto } from '../../ports/course-dtos.js';
import { termsOf } from './update-course.js';
import { lockOwned, type Actor, type RequestContext, type TeacherDeps } from './deps.js';

export interface SubmitCourseInput extends RequestContext {
  actor: Actor;
  courseId: string;
}

/** FR-014: valida que el curso esté completo y lo envía a revisión de la Dirección. */
export async function submitCourse(
  deps: TeacherDeps,
  input: SubmitCourseInput,
): Promise<ManagedCourseDto> {
  await deps.uow.run(async (tx) => {
    const course = await lockOwned(tx, input.courseId, input.actor.id);
    assertCanSubmit(course.status);

    const sections = await tx.courses.syllabusOf(course.id);
    const missing = missingForSubmission({
      description: course.description,
      terms: termsOf(course),
      sections,
    });
    if (missing.length > 0) {
      throw new DomainError(
        'COURSE_INCOMPLETE',
        'El curso está incompleto: revisa lo que falta antes de enviarlo',
        missing,
      );
    }

    const now = deps.clock.now();
    const ok = await tx.courses.update(
      course.id,
      course.version,
      { status: 'in_review', rejectionReason: null },
      now,
    );
    if (!ok)
      throw new DomainError(
        'EDIT_CONFLICT',
        'El curso cambió mientras lo enviabas. Inténtalo de nuevo.',
      );
    await tx.submissions.insert({
      id: deps.newId(),
      courseId: course.id,
      kind: 'initial',
      status: 'pending',
      proposed: null,
      submittedBy: input.actor.id,
      submittedAt: now,
      decidedBy: null,
      decidedAt: null,
      reason: null,
    });
    await tx.audit.record({
      courseId: course.id,
      actorId: input.actor.id,
      action: 'course.submitted',
      before: { status: course.status },
      after: { status: 'in_review' },
      requestId: input.requestId,
    });
  });
  return (await deps.reader.getManaged(input.courseId))!;
}
