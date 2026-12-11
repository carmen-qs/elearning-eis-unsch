import { beforeEach, describe, expect, it } from 'vitest';
import { updateCourse } from '../../../src/application/use-cases/teacher/update-course.js';
import { replaceSyllabus } from '../../../src/application/use-cases/teacher/replace-syllabus.js';
import { submitCourse } from '../../../src/application/use-cases/teacher/submit-course.js';
import { withdrawSubmission } from '../../../src/application/use-cases/teacher/withdraw-submission.js';
import { discardDraft } from '../../../src/application/use-cases/teacher/discard-draft.js';
import { getDraft } from '../../../src/application/use-cases/teacher/get-draft.js';
import { approveSubmission } from '../../../src/application/use-cases/director/approve-submission.js';
import { rejectSubmission } from '../../../src/application/use-cases/director/reject-submission.js';
import { getSubmissionDiff } from '../../../src/application/use-cases/director/get-submission-diff.js';
import type { DirectorDeps } from '../../../src/application/use-cases/director/deps.js';
import { actor, makeTeacher } from '../../support/teacher-deps.js';
import { directorId } from '../../support/director-deps.js';
import type { CourseRecord } from '../../../src/application/ports/course-repository.js';

const A = 'a'.repeat(32);
const B = 'b'.repeat(32);

let t: ReturnType<typeof makeTeacher>;
let dir: DirectorDeps;
let course: CourseRecord;

beforeEach(() => {
  t = makeTeacher();
  dir = {
    uow: t.store,
    reader: t.store,
    clock: t.store.clock,
    newId: () => t.store.nextId('d'),
    kick: t.kick,
    teachers: { profile: async () => null },
  };
  course = t.store.seedCourse({
    status: 'published',
    teacherId: actor.id,
    description: 'Lo publicado',
    publishedAt: new Date('2026-11-01T00:00:00Z'),
    sections: [
      {
        id: 's1',
        title: 'Intro',
        lessons: [
          { id: 'l1', title: 'OSI', durationSeconds: 300, videoId: A },
          { id: 'l2', title: 'TCP', durationSeconds: 200, videoId: null },
        ],
      },
    ],
  });
});

const base = () => ({ actor, courseId: course.id, requestId: 'r1' });
const live = () => t.store.courses.get(course.id)!;
const events = () =>
  t.store.outbox.rows
    .filter((r) => r.kind === 'event')
    .map((r) => r.payload as { type: string; payload: Record<string, unknown> });

async function editAndSubmit() {
  await updateCourse(t.deps, {
    ...base(),
    version: 1,
    patch: { description: 'Nueva descripción', priceCents: 2900 },
  });
  await replaceSyllabus(t.deps, {
    ...base(),
    version: 1,
    sections: [
      {
        id: 's1',
        title: 'Intro',
        lessons: [
          { id: 'l1', title: 'OSI', durationSeconds: 300 },
          { id: 'l2', title: 'TCP', durationSeconds: 200 },
          { title: 'IP', durationSeconds: 120 },
        ],
      },
    ],
  });
  // Un video nuevo de l1 terminó de procesarse en el borrador (lo hace el trabajo de video).
  const d = t.store.drafts.get(course.id)!;
  d.content.sections[0]!.lessons[0]!.videoId = B;
  await submitCourse(t.deps, base());
  return t.store.submissions.find((s) => s.kind === 'change' && s.status === 'pending')!;
}

describe('versión en borrador de un curso publicado (spec 017, US7, FR-034 a FR-040)', () => {
  it('editar datos, condiciones y temario no toca lo publicado ni su versión', async () => {
    const res = await updateCourse(t.deps, {
      ...base(),
      version: 1,
      patch: { title: 'Redes II', priceCents: 2900 },
    });
    expect(live()).toMatchObject({ title: 'Curso de prueba', priceCents: 9900, version: 1 });
    expect(t.store.drafts.get(course.id)).toMatchObject({ status: 'editing', baseVersion: 1 });
    expect(res).toMatchObject({
      title: 'Redes II',
      priceCents: 2900,
      draft: { status: 'editing' },
    });
    expect(t.store.outbox.rows).toEqual([]);
    expect(t.store.submissions).toEqual([]);

    await replaceSyllabus(t.deps, {
      ...base(),
      version: 1,
      sections: [
        { id: 's1', title: 'Intro', lessons: [{ id: 'l1', title: 'OSI', durationSeconds: 300 }] },
      ],
    });
    expect(t.store.sections.get(course.id)![0]!.lessons).toHaveLength(2);
    expect(t.store.drafts.get(course.id)!.content.sections[0]!.lessons).toEqual([
      { id: 'l1', title: 'OSI', durationSeconds: 300, videoId: A },
    ]);
    const draft = await getDraft(t.deps, base());
    expect(draft).toMatchObject({
      status: 'editing',
      baseVersion: 1,
      content: { title: 'Redes II' },
    });
  });

  it('con inscritos no se quitan clases tampoco en el borrador', async () => {
    t.enrollments.enrolled.set(course.id, new Set(['alumno']));
    await expect(
      replaceSyllabus(t.deps, {
        ...base(),
        version: 1,
        sections: [
          { id: 's1', title: 'Intro', lessons: [{ id: 'l1', title: 'OSI', durationSeconds: 300 }] },
        ],
      }),
    ).rejects.toMatchObject({ code: 'SYLLABUS_HAS_ENROLLMENTS' });
  });

  it('enviar crea un cambio con la versión completa y bloquea la edición', async () => {
    const sub = await editAndSubmit();
    expect(sub.proposed).toMatchObject({
      description: 'Nueva descripción',
      terms: { priceCents: 2900 },
    });
    expect(t.store.drafts.get(course.id)!.status).toBe('in_review');
    expect(live().status).toBe('published');
    await expect(
      updateCourse(t.deps, { ...base(), version: 1, patch: { title: 'Otro' } }),
    ).rejects.toMatchObject({ code: 'COURSE_LOCKED' });
    await expect(discardDraft(t.deps, base())).rejects.toMatchObject({ code: 'DRAFT_IN_REVIEW' });
  });

  it('no se envía sin cambios, incompleto o con videos procesándose', async () => {
    await expect(submitCourse(t.deps, base())).rejects.toMatchObject({ code: 'INVALID_STATE' });
    await updateCourse(t.deps, { ...base(), version: 1, patch: { description: ' ' } });
    await expect(submitCourse(t.deps, base())).rejects.toMatchObject({ code: 'COURSE_INCOMPLETE' });
    await updateCourse(t.deps, { ...base(), version: 1, patch: { description: 'Ok' } });
    t.store.pendingVideoCourses.add(course.id);
    await expect(submitCourse(t.deps, base())).rejects.toMatchObject({ code: 'VIDEO_PROCESSING' });
  });

  it('el cambio de categoría se muestra con nombres', async () => {
    const nueva = t.store.seedCategory({ name: 'Redes' });
    await updateCourse(t.deps, { ...base(), version: 1, patch: { categoryId: nueva.id } });
    await submitCourse(t.deps, base());
    const sub = t.store.submissions.find((s) => s.status === 'pending')!;
    const diff = await getSubmissionDiff(dir, { submissionId: sub.id });
    expect(diff.fields).toEqual([
      { field: 'category', before: course.category.name, after: 'Redes' },
    ]);
  });

  it('la Dirección ve las diferencias del cambio', async () => {
    const sub = await editAndSubmit();
    const diff = await getSubmissionDiff(dir, { submissionId: sub.id });
    expect(diff.fields.map((f) => f.field)).toEqual(['description', 'priceCents']);
    expect(diff.lessons.added).toEqual([{ id: expect.any(String), title: 'IP' }]);
    expect(diff.lessons.videoChanged).toEqual([
      { lessonId: 'l1', title: 'OSI', before: A, after: B },
    ]);
  });

  it('aprobar aplica todo en una transacción, publica los videos nuevos y borra el borrador', async () => {
    const sub = await editAndSubmit();
    await approveSubmission(dir, { directorId, submissionId: sub.id, requestId: 'r2' });
    expect(live()).toMatchObject({
      description: 'Nueva descripción',
      priceCents: 2900,
      version: 2,
      lessonCount: 3,
    });
    const lessons = t.store.sections.get(course.id)![0]!.lessons;
    expect(lessons.map((l) => [l.title, l.videoId])).toEqual([
      ['OSI', B],
      ['TCP', null],
      ['IP', null],
    ]);
    expect(t.store.drafts.has(course.id)).toBe(false);
    expect(t.store.promotedVideos).toEqual([B]);
    expect(t.store.droppedVideos).toEqual([A]);
    // Un reemplazo emite solo `ready` con `replacedVideoId` (como en la spec 015): `removed` borraría la clase entera
    // en ai-assistant. `removed` queda para clases quitadas o que se quedan sin video.
    expect(events().map((e) => e.type)).toEqual(['lesson.video.ready', 'course.change_approved']);
    expect(events()[0]!.payload).toMatchObject({ lessonId: 'l1', videoId: B, replacedVideoId: A });
    expect(t.store.outbox.rows.some((r) => r.kind === 'cache')).toBe(true);
    expect(t.store.audit.entries.at(-1)).toMatchObject({ action: 'course.change_approved' });
  });

  it('rechazar guarda el motivo, deja lo publicado igual y el borrador vuelve a edición', async () => {
    const sub = await editAndSubmit();
    await rejectSubmission(dir, {
      directorId,
      submissionId: sub.id,
      requestId: 'r2',
      reason: 'Falta la clase final',
    });
    expect(t.store.drafts.get(course.id)).toMatchObject({
      status: 'editing',
      lastRejectionReason: 'Falta la clase final',
    });
    expect(live()).toMatchObject({ description: 'Lo publicado', version: 1 });
    expect(events().at(-1)).toMatchObject({ type: 'course.rejected', payload: { kind: 'change' } });
  });

  it('retirar devuelve el borrador a edición; descartarlo borra los videos solo del borrador', async () => {
    await editAndSubmit();
    await withdrawSubmission(t.deps, base());
    expect(t.store.drafts.get(course.id)!.status).toBe('editing');
    expect(t.store.submissions.at(-1)!.status).toBe('withdrawn');
    await discardDraft(t.deps, base());
    expect(t.store.drafts.has(course.id)).toBe(false);
    expect(t.store.droppedVideos).toEqual([B]);
    expect(live().description).toBe('Lo publicado');
  });

  it('un docente no dueño no ve ni edita el borrador', async () => {
    const other = { id: 'otro', name: 'Otro' };
    await expect(getDraft(t.deps, { ...base(), actor: other })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(
      updateCourse(t.deps, { ...base(), actor: other, version: 1, patch: { title: 'X' } }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
