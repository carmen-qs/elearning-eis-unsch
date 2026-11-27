import { beforeEach, describe, expect, it } from 'vitest';
import { getMyCourse } from '../../../src/application/use-cases/teacher/get-my-course.js';
import { listMyCourses } from '../../../src/application/use-cases/teacher/list-my-courses.js';
import { submitCourse } from '../../../src/application/use-cases/teacher/submit-course.js';
import { withdrawSubmission } from '../../../src/application/use-cases/teacher/withdraw-submission.js';
import { actor, ctx, makeTeacher } from '../../support/teacher-deps.js';
import { FakeStore, paidTerms } from '../../support/fakes/store.js';

let t: ReturnType<typeof makeTeacher>;
beforeEach(() => {
  t = makeTeacher();
});
const submit = (courseId: string) => submitCourse(t.deps, { actor, ...ctx, courseId });
const withdraw = (courseId: string) => withdrawSubmission(t.deps, { actor, ...ctx, courseId });
const complete = (over = {}) => t.store.seedCourse({ sections: FakeStore.syllabus(), ...over });

describe('submitCourse (FR-014)', () => {
  it('un curso completo pasa a revisión y registra el envío y la auditoría', async () => {
    const c = complete();
    const dto = await submit(c.id);
    expect(dto).toMatchObject({ status: 'in_review', version: 2 });
    expect(t.store.submissions).toEqual([
      expect.objectContaining({
        courseId: c.id,
        kind: 'initial',
        status: 'pending',
        submittedBy: 't-1',
        proposed: null,
      }),
    ]);
    expect(t.store.audit.entries.map((e) => e.action)).toEqual(['course.submitted']);
    expect(t.store.outbox.rows).toHaveLength(0); // aún no es público
  });

  it('un curso incompleto no se envía y el error lista exactamente lo que falta', async () => {
    const c = t.store.seedCourse({ description: '', priceCents: null });
    await expect(submit(c.id)).rejects.toMatchObject({
      code: 'COURSE_INCOMPLETE',
      details: expect.arrayContaining([
        expect.objectContaining({ campo: 'description' }),
        expect.objectContaining({ campo: 'sections' }),
        expect.objectContaining({ campo: 'priceCents' }),
      ]),
    });
    expect(t.store.courses.get(c.id)!.status).toBe('draft');
    expect(t.store.submissions).toHaveLength(0);
  });

  it('un curso rechazado se corrige y se vuelve a enviar: limpia el motivo anterior', async () => {
    const c = complete({ status: 'rejected', rejectionReason: 'Falta contenido' });
    const dto = await submit(c.id);
    expect(dto).toMatchObject({ status: 'in_review', rejectionReason: null });
  });

  it('en revisión o publicado → INVALID_STATE', async () => {
    for (const status of ['in_review', 'published'] as const) {
      const c = complete({ status });
      await expect(submit(c.id)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    }
  });

  it('el curso de otro docente o inexistente → NOT_FOUND', async () => {
    const c = complete({ teacherId: 'otro' });
    for (const id of [c.id, 'no-existe'])
      await expect(submit(id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('withdrawSubmission (FR-015)', () => {
  it('un curso en revisión vuelve a borrador y su envío queda retirado', async () => {
    const c = complete();
    await submit(c.id);
    const dto = await withdraw(c.id);
    expect(dto.status).toBe('draft');
    expect(t.store.submissions[0]).toMatchObject({ status: 'withdrawn', decidedBy: 't-1' });
    expect(t.store.audit.entries.map((e) => e.action)).toEqual([
      'course.submitted',
      'course.withdrawn',
    ]);
  });

  it('en un curso publicado descarta el cambio pendiente y no toca el curso', async () => {
    const c = complete({ status: 'published' });
    const s = t.store.seedSubmission({ courseId: c.id, kind: 'change', proposed: paidTerms(100) });
    const dto = await withdraw(c.id);
    expect(dto).toMatchObject({ status: 'published', hasPendingChange: false, priceCents: 9900 });
    expect(t.store.submissions.find((x) => x.id === s.id)!.status).toBe('withdrawn');
    expect(t.store.outbox.rows).toHaveLength(0);
  });

  it('un borrador o un publicado sin cambio pendiente → INVALID_STATE', async () => {
    await expect(withdraw(complete().id)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    await expect(withdraw(complete({ status: 'published' }).id)).rejects.toMatchObject({
      code: 'INVALID_STATE',
    });
  });

  it('el curso de otro docente → NOT_FOUND', async () => {
    const c = complete({ teacherId: 'otro', status: 'in_review' });
    await expect(withdraw(c.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('listMyCourses y getMyCourse', () => {
  it('"mis cursos" solo trae los del docente, con su estado, y nunca los de otros', async () => {
    t.store.seedCourse({ id: 'a', title: 'Mío A' });
    t.store.seedCourse({ id: 'b', title: 'Mío B', status: 'published' });
    t.store.seedCourse({ id: 'x', title: 'De otro', teacherId: 'otro' });
    const page = await listMyCourses(t.deps, { teacherId: 't-1', limit: 20 });
    expect(page.items.map((c) => c.title).sort()).toEqual(['Mío A', 'Mío B']);
    expect(page.nextCursor).toBeNull();
  });

  it('filtra por estado y pagina', async () => {
    for (let i = 0; i < 3; i++) t.store.seedCourse({ id: `d${i}` });
    t.store.seedCourse({ id: 'p', status: 'published' });
    expect(
      (await listMyCourses(t.deps, { teacherId: 't-1', status: 'published', limit: 20 })).items,
    ).toHaveLength(1);
    const p1 = await listMyCourses(t.deps, { teacherId: 't-1', status: 'draft', limit: 2 });
    expect(p1.items).toHaveLength(2);
    expect(p1.nextCursor).not.toBeNull();
    const p2 = await listMyCourses(t.deps, {
      teacherId: 't-1',
      status: 'draft',
      limit: 2,
      cursor: p1.nextCursor!,
    });
    expect(p2.items).toHaveLength(1);
  });

  it('getMyCourse muestra el motivo del rechazo y el cambio pendiente', async () => {
    const c = complete({ status: 'rejected', rejectionReason: 'Falta contenido' });
    expect(await getMyCourse(t.deps, { teacherId: 't-1', courseId: c.id })).toMatchObject({
      rejectionReason: 'Falta contenido',
    });
    const p = complete({ status: 'published' });
    t.store.seedSubmission({ courseId: p.id, kind: 'change', proposed: paidTerms(100) });
    expect(await getMyCourse(t.deps, { teacherId: 't-1', courseId: p.id })).toMatchObject({
      hasPendingChange: true,
      pendingChange: { proposed: { priceCents: 100 } },
    });
  });

  it('tras rechazar un cambio sensible, el docente ve el motivo en lastChangeDecision', async () => {
    const p = complete({ status: 'published' });
    t.store.seedSubmission({
      courseId: p.id,
      kind: 'change',
      status: 'rejected',
      proposed: paidTerms(100),
      decidedBy: 'dir-1',
      decidedAt: new Date('2026-12-02T10:00:00Z'),
      reason: 'El precio es demasiado bajo',
    });
    const dto = await getMyCourse(t.deps, { teacherId: 't-1', courseId: p.id });
    expect(dto).toMatchObject({
      priceCents: 9900,
      hasPendingChange: false,
      lastChangeDecision: {
        status: 'rejected',
        reason: 'El precio es demasiado bajo',
        decidedAt: '2026-12-02T10:00:00.000Z',
      },
    });
  });

  it('la última decisión es la más reciente', async () => {
    const p = complete({ status: 'published' });
    t.store.seedSubmission({
      courseId: p.id,
      kind: 'change',
      status: 'rejected',
      proposed: paidTerms(1),
      decidedAt: new Date('2026-12-01T00:00:00Z'),
      reason: 'Antes',
    });
    t.store.seedSubmission({
      courseId: p.id,
      kind: 'change',
      status: 'approved',
      proposed: paidTerms(2),
      decidedAt: new Date('2026-12-05T00:00:00Z'),
    });
    expect(
      (await getMyCourse(t.deps, { teacherId: 't-1', courseId: p.id })).lastChangeDecision,
    ).toMatchObject({ status: 'approved' });
  });

  it('el curso de otro docente o inexistente → NOT_FOUND', async () => {
    const c = complete({ teacherId: 'otro' });
    for (const id of [c.id, 'no-existe']) {
      await expect(getMyCourse(t.deps, { teacherId: 't-1', courseId: id })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
    }
  });
});
