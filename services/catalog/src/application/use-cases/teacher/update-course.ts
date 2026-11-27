import {
  assertEditable,
  draftTermsIssues,
  resolveTerms,
  splitPatch,
  termsEqual,
  termsIssues,
  type CourseTerms,
  type ImmediateFields,
} from '../../../domain/course.js';
import { assertNoPending } from '../../../domain/submission.js';
import { termsToDto } from '../../managed-course-view.js';
import type { CourseRecord } from '../../ports/course-repository.js';
import type { ManagedCourseDto } from '../../ports/course-dtos.js';
import type { OutboxEntry } from '../../ports/outbox.js';
import { DomainError } from '../../../domain/errors.js';
import {
  assertVersion,
  lockOwned,
  validationError,
  type Actor,
  type RequestContext,
  type TeacherDeps,
} from './deps.js';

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
 * FR-012, FR-013 (opción B). En borrador y rechazado se aplica todo. En un curso **publicado**,
 * título, descripción y categoría se publican de inmediato; precio, modalidad, ventana de acceso y
 * porcentaje para certificar quedan como cambio pendiente de la Dirección y el curso conserva sus
 * valores vigentes. Un curso en revisión no se modifica.
 */
export async function updateCourse(
  deps: TeacherDeps,
  input: UpdateCourseInput,
): Promise<ManagedCourseDto> {
  const queued = await deps.uow.run(async (tx) => {
    const course = await lockOwned(tx, input.courseId, input.actor.id);
    assertEditable(course.status);
    assertVersion(course, input.version);

    const { immediate, sensitive } = splitPatch(input.patch);
    const published = course.status === 'published';
    const before = termsOf(course);
    const now = deps.clock.now();
    const outbox: OutboxEntry[] = [];

    // Solo cuenta lo que realmente cambia.
    const changed: ImmediateFields = {};
    if (immediate.title !== undefined && immediate.title !== course.title)
      changed.title = immediate.title;
    if (immediate.description !== undefined && immediate.description !== course.description)
      changed.description = immediate.description;
    let newCategory = null;
    if (immediate.categoryId !== undefined && immediate.categoryId !== course.category.id) {
      newCategory = await tx.categories.findById(immediate.categoryId);
      if (!newCategory)
        throw validationError([{ campo: 'categoryId', motivo: 'La categoría indicada no existe' }]);
      changed.categoryId = immediate.categoryId;
    }

    let nextTerms: CourseTerms | undefined;
    if (Object.keys(sensitive).length > 0) {
      const proposed = resolveTerms(before, sensitive);
      if (!termsEqual(proposed, before)) {
        if (published) {
          // Cambio sensible de un curso publicado: queda pendiente; no se toca el curso (FR-013).
          const issues = termsIssues(proposed);
          if (issues.length > 0) throw validationError(issues);
          assertNoPending(await tx.submissions.findPending(course.id));
          await tx.submissions.insert({
            id: deps.newId(),
            courseId: course.id,
            kind: 'change',
            status: 'pending',
            proposed,
            submittedBy: input.actor.id,
            submittedAt: now,
            decidedBy: null,
            decidedAt: null,
            reason: null,
          });
          await tx.audit.record({
            courseId: course.id,
            actorId: input.actor.id,
            action: 'course.change_requested',
            before: termsToDto(before),
            after: termsToDto(proposed),
            requestId: input.requestId,
          });
        } else {
          const issues = draftTermsIssues(proposed);
          if (issues.length > 0) throw validationError(issues);
          nextTerms = proposed;
        }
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
      // Lo inmediato de un curso publicado se ve en el catálogo: invalidar listado y detalle.
      if (published && Object.keys(changed).length > 0) {
        const entry = (categorySlug: string): OutboxEntry => ({
          kind: 'cache',
          payload: { list: true, slugs: [course.slug], categorySlug, requestId: input.requestId },
        });
        outbox.push(entry(newCategory ? newCategory.slug : course.category.slug));
        if (newCategory) outbox.push(entry(course.category.slug));
      }
    }

    if (outbox.length > 0) await tx.outbox.add(outbox);
    return outbox.length > 0;
  });

  if (queued) deps.kick();
  return (await deps.reader.getManaged(input.courseId))!;
}

function pick(course: CourseRecord, changed: ImmediateFields): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (changed.title !== undefined) out['title'] = course.title;
  if (changed.description !== undefined) out['description'] = course.description;
  if (changed.categoryId !== undefined) out['categoryId'] = course.category.id;
  return out;
}
