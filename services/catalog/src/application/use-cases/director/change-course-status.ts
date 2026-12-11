import { draftVideoIds } from '../../../domain/course-draft.js';
import { nextStatus, type StatusAction } from '../../../domain/course-status.js';
import { DomainError } from '../../../domain/errors.js';
import type { ManagedCourseDto } from '../../ports/course-dtos.js';
import type { OutboxEntry } from '../../ports/outbox.js';
import type { DirectorDeps } from './deps.js';

export interface ChangeStatusInput {
  directorId: string;
  courseId: string;
  action: StatusAction;
  /** Obligatorio para `retire` (10–500 caracteres). */
  reason?: string;
  requestId: string;
}

/**
 * Spec 017 (US5): la Dirección publica un curso «Próximamente» (FR-027), lo vuelve «Próximamente» (FR-026) o lo retira
 * del catálogo (FR-041). Retirar deja el curso en borrador, retira su revisión pendiente y descarta su versión en
 * borrador; quienes lo compraron conservan el acceso (progress lo resuelve con su inscripción).
 */
export async function changeCourseStatus(
  deps: DirectorDeps,
  input: ChangeStatusInput,
): Promise<ManagedCourseDto> {
  const reason = input.reason?.trim() ?? '';
  if (input.action === 'retire' && (reason.length < 10 || reason.length > 500)) {
    throw new DomainError('VALIDATION_ERROR', 'Los datos enviados no son válidos', [
      { campo: 'reason', motivo: 'Indica el motivo del retiro (entre 10 y 500 caracteres)' },
    ]);
  }

  await deps.uow.run(async (tx) => {
    const course = await tx.courses.lock(input.courseId);
    if (!course) throw new DomainError('NOT_FOUND', 'El curso no existe');
    const to = nextStatus(course.status, input.action);
    const now = deps.clock.now();
    const ok = await tx.courses.update(
      course.id,
      course.version,
      {
        status: to,
        // FR-027: la primera publicación fija la fecha; volver a «Próximamente» la conserva.
        ...(to === 'published' && !course.publishedAt ? { publishedAt: now } : {}),
      },
      now,
    );
    if (!ok) {
      throw new DomainError(
        'EDIT_CONFLICT',
        'El curso cambió mientras se actualizaba. Inténtalo de nuevo.',
      );
    }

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
    const event = (type: 'course.published' | 'course.retired', payload: Record<string, unknown>) =>
      outbox.push({
        kind: 'event',
        payload: { type, occurredAt: now.toISOString(), requestId: input.requestId, payload },
      });

    if (input.action === 'retire') {
      const pending = await tx.submissions.findPending(course.id);
      if (pending) {
        await tx.submissions.decide(pending.id, {
          status: 'withdrawn',
          decidedBy: input.directorId,
          decidedAt: now,
        });
      }
      const draft = await tx.drafts.lock(course.id);
      if (draft) {
        const live = new Set(
          (await tx.courses.syllabusOf(course.id)).flatMap((s) =>
            s.lessons.flatMap((l) => (l.videoId ? [l.videoId] : [])),
          ),
        );
        const staged = draft.content ? [...draftVideoIds(draft.content)] : [];
        await tx.drafts.dropVideos(staged.filter((id) => !live.has(id)));
        await tx.drafts.remove(course.id);
      }
      await tx.audit.record({
        courseId: course.id,
        actorId: input.directorId,
        action: 'course.retired',
        before: { status: course.status },
        after: { status: to, reason },
        requestId: input.requestId,
      });
      event('course.retired', {
        courseId: course.id,
        slug: course.slug,
        teacherId: course.teacherId,
        reason,
      });
    } else {
      await tx.audit.record({
        courseId: course.id,
        actorId: input.directorId,
        action: 'course.status_changed',
        before: { status: course.status },
        after: { status: to },
        requestId: input.requestId,
      });
      if (to === 'published') {
        event('course.published', {
          courseId: course.id,
          slug: course.slug,
          title: course.title,
          teacherId: course.teacherId,
          categoryId: course.category.id,
          modality: course.modality,
          publishedAt: (course.publishedAt ?? now).toISOString(),
        });
      }
    }
    await tx.outbox.add(outbox);
  });
  deps.kick();

  const out = await deps.reader.getManaged(input.courseId, {
    includeHistory: true,
    overlayDraft: false,
  });
  if (!out) throw new DomainError('NOT_FOUND', 'El curso no existe');
  return out;
}
