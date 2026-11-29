import { beforeEach, describe, expect, it } from 'vitest';
import { approveSubmission } from '../../../src/application/use-cases/director/approve-submission.js';
import { directorId, makeDirector } from '../../support/director-deps.js';
import { FakeStore, paidTerms } from '../../support/fakes/store.js';

let d: ReturnType<typeof makeDirector>;
beforeEach(() => {
  d = makeDirector();
});

const approve = (submissionId: string, by = directorId) =>
  approveSubmission(d.deps, { directorId: by, submissionId, requestId: 'req-9' });

function inReview() {
  const course = d.store.seedCourse({
    status: 'in_review',
    sections: FakeStore.syllabus(),
    teacherId: 'docente-1',
  });
  const sub = d.store.seedSubmission({ courseId: course.id, submittedBy: 'docente-1' });
  return { course, sub };
}
function publishedWithChange(proposed = paidTerms(4900)) {
  const course = d.store.seedCourse({
    status: 'published',
    publishedAt: new Date('2026-11-01T00:00:00Z'),
    teacherId: 'docente-1',
  });
  const sub = d.store.seedSubmission({
    courseId: course.id,
    kind: 'change',
    proposed,
    submittedBy: 'docente-1',
  });
  return { course, sub };
}

describe('approveSubmission: primer envío (FR-019)', () => {
  it('publica el curso y registra quién y cuándo lo autorizó', async () => {
    const { course, sub } = inReview();
    const res = await approve(sub.id);
    expect(d.store.courses.get(course.id)).toMatchObject({
      status: 'published',
      publishedAt: d.store.clock.now(),
      rejectionReason: null,
      version: 2,
    });
    expect(d.store.submissions[0]).toMatchObject({
      status: 'approved',
      decidedBy: directorId,
      decidedAt: d.store.clock.now(),
    });
    expect(res).toMatchObject({
      id: sub.id,
      status: 'approved',
      decidedBy: directorId,
      courseTitle: course.title,
    });
    expect(d.store.audit.entries).toEqual([
      expect.objectContaining({
        action: 'course.approved',
        actorId: directorId,
        courseId: course.id,
        before: { status: 'in_review' },
        requestId: 'req-9',
      }),
    ]);
  });

  it('encola primero la invalidación de caché (con la categoría) y luego el evento course.published', async () => {
    const { course, sub } = inReview();
    await approve(sub.id);
    expect(d.store.outbox.rows.map((r) => r.kind)).toEqual(['cache', 'event']);
    expect(d.store.outbox.rows[0]!.payload).toMatchObject({
      list: true,
      slugs: [course.slug],
      categorySlug: course.category.slug,
      requestId: 'req-9',
    });
    expect(d.store.outbox.rows[1]!.payload).toMatchObject({
      type: 'course.published',
      requestId: 'req-9',
      occurredAt: d.store.clock.now().toISOString(),
      payload: {
        courseId: course.id,
        slug: course.slug,
        title: course.title,
        teacherId: 'docente-1',
        categoryId: course.category.id,
        modality: 'paid',
        publishedAt: d.store.clock.now().toISOString(),
      },
    });
    expect(d.kick).toHaveBeenCalledTimes(1);
  });
});

describe('approveSubmission: cambio sensible de un curso publicado (FR-013)', () => {
  it('aplica las condiciones propuestas y deja intactos el estado y la fecha de publicación', async () => {
    const { course, sub } = publishedWithChange(paidTerms(4900));
    await approve(sub.id);
    expect(d.store.courses.get(course.id)).toMatchObject({
      status: 'published',
      priceCents: 4900,
      version: 2,
      publishedAt: new Date('2026-11-01T00:00:00Z'),
    });
    expect(d.store.submissions[0]).toMatchObject({ status: 'approved', decidedBy: directorId });
    expect(d.store.audit.entries[0]).toMatchObject({
      action: 'course.change_approved',
      before: expect.objectContaining({ priceCents: 9900 }),
      after: expect.objectContaining({ priceCents: 4900 }),
    });
  });

  it('invalida el catálogo y avisa con course.change_approved, pero NO emite course.published (ya estaba publicado)', async () => {
    const { course, sub } = publishedWithChange();
    await approve(sub.id);
    expect(d.store.outbox.rows.map((r) => r.kind).sort()).toEqual(['cache', 'event']);
    expect(
      d.store.outbox.rows.map((r) => (r.payload as { type?: string }).type).filter(Boolean),
    ).toEqual(['course.change_approved']);
    expect(d.store.outbox.rows.find((r) => r.kind === 'cache')!.payload).toMatchObject({
      list: true,
      slugs: [course.slug],
    });
  });

  it('puede pasar de pago a gratuito: queda la ventana y se borra el precio', async () => {
    const free = {
      modality: 'free_limited' as const,
      priceCents: null,
      accessStart: new Date('2026-12-01T00:00:00Z'),
      accessEnd: new Date('2026-12-31T00:00:00Z'),
      minProgressPct: 75,
    };
    const { course, sub } = publishedWithChange(free);
    await approve(sub.id);
    expect(d.store.courses.get(course.id)).toMatchObject({
      modality: 'free_limited',
      priceCents: null,
      minProgressPct: 75,
      accessStart: free.accessStart,
    });
  });
});

describe('approveSubmission: reglas', () => {
  it.each(['approved', 'rejected', 'withdrawn'] as const)(
    'un envío %s no se puede autorizar (INVALID_STATE) y no cambia nada',
    async (status) => {
      const course = d.store.seedCourse({ status: 'in_review' });
      const sub = d.store.seedSubmission({ courseId: course.id, status });
      await expect(approve(sub.id)).rejects.toMatchObject({ code: 'INVALID_STATE' });
      expect(d.store.courses.get(course.id)!.status).toBe('in_review');
      expect(d.store.outbox.rows).toHaveLength(0);
      expect(d.kick).not.toHaveBeenCalled();
    },
  );

  it('un primer envío cuyo curso ya no está en revisión → INVALID_STATE', async () => {
    const course = d.store.seedCourse({ status: 'draft' });
    const sub = d.store.seedSubmission({ courseId: course.id });
    await expect(approve(sub.id)).rejects.toMatchObject({ code: 'INVALID_STATE' });
  });

  it('un cambio sensible cuyo curso no está publicado → INVALID_STATE', async () => {
    const course = d.store.seedCourse({ status: 'rejected' });
    const sub = d.store.seedSubmission({
      courseId: course.id,
      kind: 'change',
      proposed: paidTerms(1),
    });
    await expect(approve(sub.id)).rejects.toMatchObject({ code: 'INVALID_STATE' });
  });

  it('un envío inexistente → NOT_FOUND', async () => {
    await expect(approve('no-existe')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('el autor no puede autorizar su propio curso, aunque tenga el rol de Dirección', async () => {
    const { course, sub } = inReview();
    await expect(approve(sub.id, 'docente-1')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(d.store.courses.get(course.id)!.status).toBe('in_review');
    expect(d.store.submissions[0]!.status).toBe('pending');
    expect(d.store.audit.entries).toHaveLength(0);
  });

  it('un cambio propuesto que ya no es válido se rechaza sin tocar el curso', async () => {
    const { course, sub } = publishedWithChange({ ...paidTerms(), priceCents: 0 });
    await expect(approve(sub.id)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(d.store.courses.get(course.id)!.priceCents).toBe(9900);
  });

  it('si la versión del curso cambió justo antes, falla sin dejar nada a medias', async () => {
    const { course, sub } = inReview();
    const original = d.store.courses.get(course.id)!;
    // simula que otra transacción subió la versión entre el bloqueo y la actualización
    const realUpdate = d.store.run.bind(d.store);
    d.deps.uow = {
      run: (fn) =>
        realUpdate(async (tx) => {
          const update = tx.courses.update.bind(tx.courses);
          tx.courses.update = async (id, _v, patch, now) =>
            update(id, original.version + 99, patch, now);
          return fn(tx);
        }),
    };
    await expect(approve(sub.id)).rejects.toMatchObject({ code: 'EDIT_CONFLICT' });
    expect(d.store.submissions[0]!.status).toBe('pending');
    expect(d.store.outbox.rows).toHaveLength(0);
  });
});
