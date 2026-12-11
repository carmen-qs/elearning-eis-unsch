import { draftVideoIds } from '../../../domain/course-draft.js';
import { DomainError } from '../../../domain/errors.js';
import { lockOwned, type Actor, type RequestContext, type TeacherDeps } from './deps.js';

/** Spec 017 (US7): descarta el borrador de un curso vivo; sus videos que no están publicados se borran. */
export async function discardDraft(
  deps: TeacherDeps,
  input: RequestContext & { actor: Actor; courseId: string },
): Promise<void> {
  await deps.uow.run(async (tx) => {
    const course = await lockOwned(tx, input.courseId, input.actor.id);
    const draft = await tx.drafts.lock(course.id);
    if (!draft) throw new DomainError('NOT_FOUND', 'Este curso no tiene cambios en borrador');
    if (draft.status === 'in_review') {
      throw new DomainError(
        'DRAFT_IN_REVIEW',
        'Tus cambios están en revisión: retíralos de la revisión antes de descartarlos',
      );
    }
    const live = new Set(
      (await tx.courses.syllabusOf(course.id)).flatMap((s) =>
        s.lessons.flatMap((l) => (l.videoId ? [l.videoId] : [])),
      ),
    );
    await tx.drafts.dropVideos([...draftVideoIds(draft.content)].filter((id) => !live.has(id)));
    await tx.drafts.remove(course.id);
    await tx.audit.record({
      courseId: course.id,
      actorId: input.actor.id,
      action: 'course.draft_discarded',
      requestId: input.requestId,
    });
  });
}
