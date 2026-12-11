import { missingForSubmission } from '../../../domain/course.js';
import type { CourseDraftContent } from '../../../domain/course-draft.js';
import { diffCourse } from '../../../domain/course-diff.js';
import { DomainError } from '../../../domain/errors.js';
import type { CourseRecord, Tx } from '../../ports/course-repository.js';
import type { OutboxEntry } from '../../ports/outbox.js';
import type { DomainEventType } from '../../ports/event-publisher.js';
import { liveContent } from '../teacher/live-draft.js';

/**
 * Spec 017 (FR-037): aplica la versión aprobada sobre el curso vivo, dentro de la transacción de la decisión. Datos,
 * condiciones, temario (ids estables) y el video de cada clase; los videos nuevos dejan de ser `staged` y los
 * reemplazados o quitados se borran (el trigger encola sus objetos). Devuelve los eventos de video para el outbox.
 */
export async function applyDraft(
  tx: Tx,
  course: CourseRecord,
  content: CourseDraftContent,
  ctx: { requestId: string; now: Date },
): Promise<{ events: OutboxEntry[]; categorySlug: string; diff: ReturnType<typeof diffCourse> }> {
  const issues = missingForSubmission(content);
  if (issues.length > 0) {
    throw new DomainError('VALIDATION_ERROR', 'Los datos enviados no son válidos', issues);
  }
  let categorySlug = course.category.slug;
  if (content.categoryId !== course.category.id) {
    const category = await tx.categories.findById(content.categoryId);
    if (!category) {
      throw new DomainError('VALIDATION_ERROR', 'Los datos enviados no son válidos', [
        { campo: 'categoryId', motivo: 'La categoría indicada ya no existe' },
      ]);
    }
    categorySlug = category.slug;
  }

  const current = await tx.courses.syllabusOf(course.id);
  const diff = diffCourse(liveContent(course, current), content);
  const liveVideo = new Map(
    current.flatMap((s) => s.lessons.map((l) => [l.id, l.videoId ?? null])),
  );
  const lessons = content.sections.flatMap((s) => s.lessons);

  await tx.courses.replaceSyllabus(course.id, content.sections);
  await tx.courses.setLessonVideos(
    course.id,
    lessons.map((l) => ({ lessonId: l.id, videoId: l.videoId })),
  );
  const ok = await tx.courses.update(
    course.id,
    course.version,
    {
      title: content.title,
      description: content.description,
      categoryId: content.categoryId,
      terms: content.terms,
      durationSeconds: lessons.reduce((n, l) => n + l.durationSeconds, 0),
      lessonCount: lessons.length,
    },
    ctx.now,
  );
  if (!ok)
    throw new DomainError(
      'EDIT_CONFLICT',
      'El curso cambió mientras se decidía. Inténtalo de nuevo.',
    );

  const event = (type: DomainEventType, payload: Record<string, unknown>): OutboxEntry => ({
    kind: 'event',
    payload: { type, occurredAt: ctx.now.toISOString(), requestId: ctx.requestId, payload },
  });
  const removed: OutboxEntry[] = [];
  const ready: OutboxEntry[] = [];
  const promote: string[] = [];
  const drop: string[] = [];
  const kept = new Set(lessons.map((l) => l.id));
  for (const [lessonId, videoId] of liveVideo) {
    if (!kept.has(lessonId) && videoId) {
      drop.push(videoId);
      removed.push(event('lesson.video.removed', { lessonId, courseId: course.id, videoId }));
    }
  }
  for (const l of lessons) {
    const before = liveVideo.get(l.id) ?? null;
    if (before === l.videoId) continue;
    if (before) drop.push(before);
    if (l.videoId) {
      promote.push(l.videoId);
      ready.push(
        event('lesson.video.ready', {
          lessonId: l.id,
          courseId: course.id,
          videoId: l.videoId,
          durationSeconds: l.durationSeconds,
          replacedVideoId: before,
        }),
      );
    } else if (before) {
      removed.push(
        event('lesson.video.removed', { lessonId: l.id, courseId: course.id, videoId: before }),
      );
    }
  }
  await tx.drafts.promoteVideos(promote);
  await tx.drafts.dropVideos(drop);
  await tx.drafts.remove(course.id);
  return { events: [...removed, ...ready], categorySlug, diff };
}
