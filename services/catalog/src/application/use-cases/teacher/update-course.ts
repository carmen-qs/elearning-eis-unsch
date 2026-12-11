import {
  assertEditable,
  draftTermsIssues,
  resolveTerms,
  splitPatch,
  termsEqual,
  type CourseTerms,
  type ImmediateFields,
} from '../../../domain/course.js';
import { termsToDto } from '../../managed-course-view.js';
import type { CourseRecord } from '../../ports/course-repository.js';
import type { ManagedCourseDto } from '../../ports/course-dtos.js';
import { DomainError } from '../../../domain/errors.js';
import {
  assertVersion,
  lockOwned,
  validationError,
  type Actor,
  type RequestContext,
  type TeacherDeps,
} from './deps.js';
import { editDraftFields } from '../../../domain/course-draft.js';
import { editsGoToDraft, openDraft } from './live-draft.js';

export interface UpdateCourseInput extends RequestContext {
  actor: Actor;
  courseId: string;
  /** Versión leída por el cliente (bloqueo optimista). */
  version: number;
  patch: ImmediateFields & Partial<CourseTerms>;
}

export const termsOf = (c: CourseRecord): CourseTerms => ({
  modality: c.modality,
  priceCents: c.priceCents,
  accessStart: c.accessStart,
  accessEnd: c.accessEnd,
  minProgressPct: c.minProgressPct,
});

/**
 * FR-012. En borrador y rechazado se aplica todo. Spec 017 (FR-034, reemplaza FR-013 de la spec 002): en un curso
 * vivo (`published` o `coming_soon`) todo va a su versión en borrador y nada se ve hasta que la Dirección la
 * aprueba. Un curso en revisión no se modifica.
 */
export async function updateCourse(
  deps: TeacherDeps,
  input: UpdateCourseInput,
): Promise<ManagedCourseDto> {
  await deps.uow.run(async (tx) => {
    const course = await lockOwned(tx, input.courseId, input.actor.id);
    assertEditable(course.status);
    assertVersion(course, input.version);

    if (editsGoToDraft(course)) {
      const now = deps.clock.now();
      const draft = await openDraft(tx, course, input.actor.id, now);
      if (
        input.patch.categoryId !== undefined &&
        input.patch.categoryId !== draft.content.categoryId &&
        !(await tx.categories.findById(input.patch.categoryId))
      ) {
        throw validationError([{ campo: 'categoryId', motivo: 'La categoría indicada no existe' }]);
      }
      const content = editDraftFields(draft.content, input.patch);
      await tx.drafts.save({ ...draft, content, updatedAt: now });
      await tx.audit.record({
        courseId: course.id,
        actorId: input.actor.id,
        action: 'course.draft_updated',
        after: { fields: Object.keys(input.patch) },
        requestId: input.requestId,
      });
      return;
    }

    const { immediate, sensitive } = splitPatch(input.patch);
    const before = termsOf(course);
    const now = deps.clock.now();

    // Solo cuenta lo que realmente cambia.
    const changed: ImmediateFields = {};
    if (immediate.title !== undefined && immediate.title !== course.title)
      changed.title = immediate.title;
    if (immediate.description !== undefined && immediate.description !== course.description)
      changed.description = immediate.description;
    if (immediate.categoryId !== undefined && immediate.categoryId !== course.category.id) {
      if (!(await tx.categories.findById(immediate.categoryId)))
        throw validationError([{ campo: 'categoryId', motivo: 'La categoría indicada no existe' }]);
      changed.categoryId = immediate.categoryId;
    }

    let nextTerms: CourseTerms | undefined;
    if (Object.keys(sensitive).length > 0) {
      const proposed = resolveTerms(before, sensitive);
      if (!termsEqual(proposed, before)) {
        const issues = draftTermsIssues(proposed);
        if (issues.length > 0) throw validationError(issues);
        nextTerms = proposed;
      }
    }

    if (Object.keys(changed).length > 0 || nextTerms) {
      const ok = await tx.courses.update(
        course.id,
        input.version,
        { ...changed, ...(nextTerms ? { terms: nextTerms } : {}), teacherName: input.actor.name },
        now,
      );
      if (!ok)
        throw new DomainError(
          'EDIT_CONFLICT',
          'El curso cambió desde que lo abriste. Recarga la página para ver la versión vigente.',
        );
      await tx.audit.record({
        courseId: course.id,
        actorId: input.actor.id,
        action: 'course.updated',
        before: { ...pick(course, changed), ...(nextTerms ? termsToDto(before) : {}) },
        after: { ...changed, ...(nextTerms ? termsToDto(nextTerms) : {}) },
        requestId: input.requestId,
      });
    }
  });

  return (await deps.reader.getManaged(input.courseId))!;
}

function pick(course: CourseRecord, changed: ImmediateFields): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (changed.title !== undefined) out['title'] = course.title;
  if (changed.description !== undefined) out['description'] = course.description;
  if (changed.categoryId !== undefined) out['categoryId'] = course.category.id;
  return out;
}
