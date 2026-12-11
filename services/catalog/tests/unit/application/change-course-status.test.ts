import { beforeEach, describe, expect, it } from 'vitest';
import { approveSubmission } from '../../../src/application/use-cases/director/approve-submission.js';
import { changeCourseStatus } from '../../../src/application/use-cases/director/change-course-status.js';
import { directorId, makeDirector } from '../../support/director-deps.js';
import { FakeStore } from '../../support/fakes/store.js';

// Spec 017 (US5, FR-026, FR-027, FR-041): «Próximamente», publicar y retirar, solo la Dirección.

let d: ReturnType<typeof makeDirector>;
beforeEach(() => {
  d = makeDirector();
});
const change = (courseId: string, action: 'publish' | 'coming_soon' | 'retire', reason?: string) =>
  changeCourseStatus(d.deps, {
    directorId,
    courseId,
    action,
    ...(reason !== undefined ? { reason } : {}),
    requestId: 'req-5',
  });
const events = () =>
  d.store.outbox.rows
    .map((r) => r.payload as { type?: string })
    .filter((p) => p.type)
    .map((p) => p.type);

describe('approveSubmission con as=coming_soon', () => {
  it('el primer envío queda «Próximamente» sin fecha de publicación', async () => {
    const c = d.store.seedCourse({
      status: 'in_review',
      sections: FakeStore.syllabus(),
      teacherId: 'doc',
    });
    const sub = d.store.seedSubmission({ courseId: c.id, submittedBy: 'doc' });
    await approveSubmission(d.deps, {
      directorId,
      submissionId: sub.id,
      requestId: 'r',
      as: 'coming_soon',
    });
    expect(d.store.courses.get(c.id)).toMatchObject({ status: 'coming_soon', publishedAt: null });
    expect(d.store.audit.entries[0]).toMatchObject({
      action: 'course.approved',
      after: expect.objectContaining({ status: 'coming_soon' }),
    });
    expect(events()).not.toContain('course.published');
  });
});

describe('changeCourseStatus', () => {
  it('«Próximamente» → publicado sin otra revisión: fecha de publicación, evento y auditoría', async () => {
    const c = d.store.seedCourse({ status: 'coming_soon', teacherId: 'doc' });
    const out = await change(c.id, 'publish');
    expect(out.status).toBe('published');
    expect(d.store.courses.get(c.id)!.publishedAt).toEqual(d.store.clock.now());
    expect(events()).toContain('course.published');
    expect(d.store.audit.entries[0]).toMatchObject({
      action: 'course.status_changed',
      before: { status: 'coming_soon' },
      after: { status: 'published' },
      requestId: 'req-5',
    });
    // y de vuelta a «Próximamente» conserva la fecha original
    await change(c.id, 'coming_soon');
    expect(d.store.courses.get(c.id)).toMatchObject({
      status: 'coming_soon',
      publishedAt: d.store.clock.now(),
    });
  });

  it('retirar exige un motivo de 10–500 caracteres, retira la revisión pendiente y avisa', async () => {
    const c = d.store.seedCourse({ status: 'published', teacherId: 'doc' });
    d.store.seedSubmission({ courseId: c.id, kind: 'change', submittedBy: 'doc' });
    for (const reason of [undefined, 'corto', 'x'.repeat(501)]) {
      await expect(change(c.id, 'retire', reason)).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
      });
    }
    const out = await change(c.id, 'retire', '  Contenido desactualizado para el ciclo 2027  ');
    expect(out.status).toBe('draft');
    expect(d.store.submissions[0]).toMatchObject({ status: 'withdrawn', decidedBy: directorId });
    expect(d.store.audit.entries.at(-1)).toMatchObject({
      action: 'course.retired',
      before: { status: 'published' },
      after: { status: 'draft', reason: 'Contenido desactualizado para el ciclo 2027' },
    });
    expect(events()).toContain('course.retired');
    const cache = d.store.outbox.rows.find((r) => (r.payload as { list?: boolean }).list);
    expect(cache).toBeDefined();
  });

  it('transiciones no válidas y curso inexistente', async () => {
    const c = d.store.seedCourse({ status: 'draft' });
    await expect(change(c.id, 'publish')).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
    await expect(change(c.id, 'retire', 'Motivo suficientemente largo')).rejects.toMatchObject({
      code: 'INVALID_TRANSITION',
    });
    await expect(change('no-existe', 'publish')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('retirar un curso vivo descarta su versión en borrador', async () => {
    const c = d.store.seedCourse({ status: 'published' });
    d.store.drafts.set(c.id, { courseId: c.id } as never);
    await change(c.id, 'retire', 'Motivo suficientemente largo');
    expect(d.store.drafts.has(c.id)).toBe(false);
  });
});
