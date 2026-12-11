import { DomainError } from '../../../domain/errors.js';
import { draftContentToJson, type DraftContentJson } from '../../managed-course-view.js';
import { lockOwned, type Actor, type RequestContext, type TeacherDeps } from './deps.js';

export interface DraftDto {
  content: DraftContentJson;
  status: 'editing' | 'in_review';
  lastRejectionReason: string | null;
  baseVersion: number;
  updatedAt: string;
}

/** Spec 017 (US7): la versión en borrador de un curso vivo, para su docente. */
export async function getDraft(
  deps: TeacherDeps,
  input: RequestContext & { actor: Actor; courseId: string },
): Promise<DraftDto> {
  const draft = await deps.uow.run(async (tx) => {
    await lockOwned(tx, input.courseId, input.actor.id);
    return tx.drafts.lock(input.courseId);
  });
  if (!draft) throw new DomainError('NOT_FOUND', 'Este curso no tiene cambios en borrador');
  return {
    content: draftContentToJson(draft.content),
    status: draft.status,
    lastRejectionReason: draft.lastRejectionReason,
    baseVersion: draft.baseVersion,
    updatedAt: draft.updatedAt.toISOString(),
  };
}
