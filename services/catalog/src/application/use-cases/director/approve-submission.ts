import { isLive, termsIssues, type CourseTerms } from '../../../domain/course.js';
import { DomainError } from '../../../domain/errors.js';
import { assertPending, isDraftContent } from '../../../domain/submission.js';
import { applyDraft } from './apply-draft.js';
import { submissionToDto, termsToDto } from '../../managed-course-view.js';
import type { SubmissionDto } from '../../ports/course-dtos.js';
import type { OutboxEntry } from '../../ports/outbox.js';
import { termsOf } from '../teacher/update-course.js';
import { lockForDecision, type DecisionInput, type DirectorDeps } from './deps.js';

const CONFLICT = 'El curso cambió mientras se decidía. Inténtalo de nuevo.';

/**
 * FR-019, FR-013: autoriza un envío. El primer envío publica el curso (`published_at`, quién y
 * cuándo); un cambio sensible aplica las condiciones propuestas sobre el curso ya publicado. Todo
 * (curso, revisión, auditoría y filas del outbox) en una sola transacción: el relé invalida la
 * caché, purga el borde y publica `course.published` después (ADR-016).
 */
export async function approveSubmission(
  deps: DirectorDeps,
  input: DecisionInput,
): Promise<SubmissionDto> {
  const result = await deps.uow.run(async (tx) => {
    const { submission, course } = await lockForDecision(tx, input);
    assertPending(submission);
    const now = deps.clock.now();
    const outbox: OutboxEntry[] = [
      {
        kind: 'cache',
        payload: {
          list: true,
          slugs: [course.slug],
          categorySlug: course.category.slug,
          requestId: input.requestId,
        },
      },
    ];

    if (submission.kind === 'initial') {
      if (course.status !== 'in_review') {
        throw new DomainError('INVALID_STATE', 'El curso ya no está en revisión');
      }
      const as = input.as ?? 'published';
      const ok = await tx.courses.update(
        course.id,
        course.version,
        as === 'published'
          ? { status: 'published', publishedAt: now, rejectionReason: null }
          : { status: 'coming_soon', rejectionReason: null },
        now,
      );
      if (!ok) throw new DomainError('EDIT_CONFLICT', CONFLICT);
      await tx.audit.record({
        courseId: course.id,
        actorId: input.directorId,
        action: 'course.approved',
        before: { status: 'in_review' },
        after:
          as === 'published'
            ? { status: 'published', publishedAt: now.toISOString() }
            : { status: 'coming_soon' },
        requestId: input.requestId,
      });
      // «Próximamente» (FR-026): se ve en el catálogo, pero aún no se publica ni se vende.
      if (as === 'published')
        outbox.push({
          kind: 'event',
          payload: {
            type: 'course.published',
            occurredAt: now.toISOString(),
            requestId: input.requestId,
            payload: {
              courseId: course.id,
              slug: course.slug,
              title: course.title,
              teacherId: course.teacherId,
              categoryId: course.category.id,
              modality: course.modality,
              publishedAt: now.toISOString(),
            },
          },
        });
    } else if (isDraftContent(submission.proposed)) {
      // Spec 017 (FR-037): la versión completa en borrador reemplaza lo publicado.
      if (!isLive(course.status))
        throw new DomainError('INVALID_STATE', 'El curso ya no está publicado');
      const applied = await applyDraft(tx, course, submission.proposed, {
        requestId: input.requestId,
        now,
      });
      if (applied.categorySlug !== course.category.slug) {
        outbox.push({
          kind: 'cache',
          payload: {
            list: true,
            slugs: [],
            categorySlug: applied.categorySlug,
            requestId: input.requestId,
          },
        });
      }
      outbox.push(...applied.events, {
        kind: 'event',
        payload: {
          type: 'course.change_approved',
          occurredAt: now.toISOString(),
          requestId: input.requestId,
          payload: {
            courseId: course.id,
            slug: course.slug,
            title: submission.proposed.title,
            teacherId: course.teacherId,
          },
        },
      });
      await tx.audit.record({
        courseId: course.id,
        actorId: input.directorId,
        action: 'course.change_approved',
        before: { title: course.title },
        after: { fields: applied.diff.fields.map((f) => f.field), lessons: applied.diff.lessons },
        requestId: input.requestId,
      });
    } else {
      if (course.status !== 'published')
        throw new DomainError('INVALID_STATE', 'El curso ya no está publicado');
      const proposed: CourseTerms | null = submission.proposed;
      const issues = proposed
        ? termsIssues(proposed)
        : [{ campo: 'proposed', motivo: 'El cambio no trae condiciones' }];
      if (!proposed || issues.length > 0) {
        throw new DomainError('VALIDATION_ERROR', 'Los datos enviados no son válidos', issues);
      }
      const ok = await tx.courses.update(course.id, course.version, { terms: proposed }, now);
      if (!ok) throw new DomainError('EDIT_CONFLICT', CONFLICT);
      outbox.push({
        kind: 'event',
        payload: {
          type: 'course.change_approved',
          occurredAt: now.toISOString(),
          requestId: input.requestId,
          payload: {
            courseId: course.id,
            slug: course.slug,
            title: course.title,
            teacherId: course.teacherId,
          },
        },
      });
      await tx.audit.record({
        courseId: course.id,
        actorId: input.directorId,
        action: 'course.change_approved',
        before: termsToDto(termsOf(course)),
        after: termsToDto(proposed),
        requestId: input.requestId,
      });
    }

    await tx.submissions.decide(submission.id, {
      status: 'approved',
      decidedBy: input.directorId,
      decidedAt: now,
    });
    await tx.outbox.add(outbox);
    return submissionToDto(
      { ...submission, status: 'approved', decidedBy: input.directorId, decidedAt: now },
      { courseTitle: course.title, teacherName: course.teacherName },
    );
  });

  deps.kick();
  return result;
}
