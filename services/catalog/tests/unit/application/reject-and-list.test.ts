import { beforeEach, describe, expect, it } from 'vitest';
import { getCourseAsDirector } from '../../../src/application/use-cases/director/get-course-as-director.js';
import { listSubmissions } from '../../../src/application/use-cases/director/list-submissions.js';
import { rejectSubmission } from '../../../src/application/use-cases/director/reject-submission.js';
import { directorId, makeDirector } from '../../support/director-deps.js';
import { FakeStore, paidTerms } from '../../support/fakes/store.js';

let d: ReturnType<typeof makeDirector>;
beforeEach(() => {
  d = makeDirector();
});
const reject = (submissionId: string, reason: string | undefined, by = directorId) =>
  rejectSubmission(d.deps, { directorId: by, submissionId, reason, requestId: 'req-8' });

describe('rejectSubmission (FR-019)', () => {
  it('sin motivo (vacío o solo espacios) falla con VALIDATION_ERROR y no toca nada', async () => {
    const course = d.store.seedCourse({ status: 'in_review' });
    const sub = d.store.seedSubmission({ courseId: course.id });
    for (const r of [undefined, '', '   ']) {
      await expect(reject(sub.id, r)).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
        details: [expect.objectContaining({ campo: 'reason' })],
      });
    }
    expect(d.store.courses.get(course.id)!.status).toBe('in_review');
    expect(d.store.submissions[0]!.status).toBe('pending');
  });

  it('un primer envío pasa a rechazado y el docente ve el motivo (data-model.md courses.rejection_reason)', async () => {
    const course = d.store.seedCourse({ status: 'in_review', teacherId: 'docente-1' });
    const sub = d.store.seedSubmission({ courseId: course.id, submittedBy: 'docente-1' });
    const res = await reject(sub.id, '  Falta contenido práctico  ');
    expect(d.store.courses.get(course.id)).toMatchObject({
      status: 'rejected',
      rejectionReason: 'Falta contenido práctico',
      version: 2,
    });
    expect(d.store.submissions[0]).toMatchObject({
      status: 'rejected',
      reason: 'Falta contenido práctico',
      decidedBy: directorId,
    });
    expect(res).toMatchObject({ status: 'rejected', reason: 'Falta contenido práctico' });
    expect(d.store.audit.entries).toEqual([
      expect.objectContaining({
        action: 'course.rejected',
        actorId: directorId,
        after: expect.objectContaining({ status: 'rejected', reason: 'Falta contenido práctico' }),
      }),
    ]);
  });

  it('un rechazo no invalida el catálogo (el curso nunca fue público) pero avisa al docente con course.rejected', async () => {
    const course = d.store.seedCourse({ status: 'in_review' });
    const sub = d.store.seedSubmission({ courseId: course.id });
    await reject(sub.id, 'No cumple');
    expect(d.store.outbox.rows.map((r) => r.kind)).toEqual(['event']);
    expect(d.store.outbox.rows[0]!.payload).toMatchObject({
      type: 'course.rejected',
      payload: {
        courseId: course.id,
        teacherId: course.teacherId,
        kind: 'initial',
        reason: 'No cumple',
      },
    });
    expect(d.kick).toHaveBeenCalledTimes(1);
  });

  it('un cambio sensible rechazado conserva los valores anteriores y el curso sigue publicado', async () => {
    const course = d.store.seedCourse({ status: 'published', priceCents: 9900 });
    const sub = d.store.seedSubmission({
      courseId: course.id,
      kind: 'change',
      proposed: paidTerms(100),
    });
    await reject(sub.id, 'El precio es demasiado bajo');
    expect(d.store.courses.get(course.id)).toMatchObject({
      status: 'published',
      priceCents: 9900,
      version: 1,
      rejectionReason: null,
    });
    expect(d.store.submissions[0]).toMatchObject({
      status: 'rejected',
      reason: 'El precio es demasiado bajo',
    });
    expect(d.store.audit.entries[0]).toMatchObject({ action: 'course.change_rejected' });
    expect(d.store.outbox.rows.map((r) => (r.payload as { type?: string }).type)).toEqual([
      'course.rejected',
    ]);
    expect(d.store.outbox.rows[0]!.payload).toMatchObject({ payload: { kind: 'change' } });
  });

  it('no se puede rechazar lo que no está pendiente, lo inexistente ni lo propio', async () => {
    const course = d.store.seedCourse({ status: 'in_review', teacherId: 'docente-1' });
    const done = d.store.seedSubmission({ courseId: course.id, status: 'approved' });
    await expect(reject(done.id, 'x')).rejects.toMatchObject({ code: 'INVALID_STATE' });
    await expect(reject('no-existe', 'x')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const mine = d.store.seedSubmission({ courseId: course.id });
    await expect(reject(mine.id, 'x', 'docente-1')).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('un primer envío cuyo curso no está en revisión → INVALID_STATE', async () => {
    const course = d.store.seedCourse({ status: 'draft' });
    const sub = d.store.seedSubmission({ courseId: course.id });
    await expect(reject(sub.id, 'x')).rejects.toMatchObject({ code: 'INVALID_STATE' });
  });
});

describe('listSubmissions (FR-018)', () => {
  it('por defecto solo los pendientes, los más antiguos primero, con docente y fecha de envío', async () => {
    const mk = (title: string, teacher: string, minutesAgo: number) => {
      const c = d.store.seedCourse({ title, teacherName: teacher, status: 'in_review' });
      d.store.seedSubmission({
        courseId: c.id,
        submittedAt: new Date(d.store.clock.now().getTime() - minutesAgo * 60_000),
      });
    };
    mk('Nuevo', 'Luis', 1);
    mk('Antiguo', 'María', 30);
    mk('Medio', 'Ana', 10);
    const done = d.store.seedCourse({ title: 'Ya resuelto', status: 'published' });
    d.store.seedSubmission({ courseId: done.id, status: 'approved' });

    const page = await listSubmissions(d.deps, { limit: 20 });
    expect(page.items.map((s) => s.courseTitle)).toEqual(['Antiguo', 'Medio', 'Nuevo']);
    expect(page.items[0]).toMatchObject({
      teacherName: 'María',
      status: 'pending',
      submittedAt: expect.any(String),
    });
  });

  it('filtra por estado y pagina', async () => {
    for (let i = 0; i < 3; i++) {
      const c = d.store.seedCourse({ status: 'rejected' });
      d.store.seedSubmission({ courseId: c.id, status: 'rejected', reason: 'x' });
    }
    const p1 = await listSubmissions(d.deps, { status: 'rejected', limit: 2 });
    expect(p1.items).toHaveLength(2);
    const p2 = await listSubmissions(d.deps, {
      status: 'rejected',
      limit: 2,
      cursor: p1.nextCursor!,
    });
    expect(p2.items).toHaveLength(1);
    expect((await listSubmissions(d.deps, { limit: 10 })).items).toHaveLength(0);
  });
});

describe('getCourseAsDirector (FR-012, FR-018, FR-021)', () => {
  it('cualquier curso, con su temario completo y el historial de revisiones (quién, cuándo y motivo)', async () => {
    const c = d.store.seedCourse({
      status: 'published',
      sections: FakeStore.syllabus(2, 2),
      teacherId: 'docente-1',
    });
    d.store.seedSubmission({
      courseId: c.id,
      status: 'approved',
      decidedBy: directorId,
      decidedAt: new Date('2026-12-01T10:00:00Z'),
      submittedAt: new Date('2026-11-30T10:00:00Z'),
    });
    d.store.seedSubmission({
      courseId: c.id,
      kind: 'change',
      status: 'rejected',
      proposed: paidTerms(1),
      decidedBy: directorId,
      decidedAt: new Date('2026-12-02T10:00:00Z'),
      reason: 'Muy bajo',
      submittedAt: new Date('2026-12-01T12:00:00Z'),
    });
    const dto = await getCourseAsDirector(d.deps, { courseId: c.id });
    expect(dto.sections).toHaveLength(2);
    expect(dto.submissions).toHaveLength(2);
    expect(dto.submissions![0]).toMatchObject({
      kind: 'initial',
      status: 'approved',
      decidedBy: directorId,
    });
    expect(dto.submissions![1]).toMatchObject({
      kind: 'change',
      status: 'rejected',
      reason: 'Muy bajo',
    });
  });

  it('un curso inexistente → NOT_FOUND', async () => {
    await expect(getCourseAsDirector(d.deps, { courseId: 'no-existe' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});
