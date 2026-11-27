import { beforeEach, describe, expect, it } from 'vitest';
import { setReviewVisibility } from '../../../src/application/use-cases/director/set-review-visibility.js';
import { directorId, makeDirector } from '../../support/director-deps.js';

let d: ReturnType<typeof makeDirector>;
beforeEach(() => {
  d = makeDirector();
});

const setup = (rating = 4) => {
  const course = d.store.seedCourse({ status: 'published', teacherId: 'docente-1' });
  const review = d.store.seedReview({ courseId: course.id, rating, studentId: 'est-1' });
  d.store.seedReview({ courseId: course.id, rating: 2, studentId: 'est-2' });
  return { course, review };
};
const hide = (reviewId: string, reason: string | undefined = 'Lenguaje ofensivo') =>
  setReviewVisibility(d.deps, { directorId, requestId: 'req-4', reviewId, hidden: true, reason });
const hideWithout = (reviewId: string, reason: string | undefined) =>
  setReviewVisibility(d.deps, { directorId, requestId: 'req-4', reviewId, hidden: true, reason });
const show = (reviewId: string) =>
  setReviewVisibility(d.deps, { directorId, requestId: 'req-4', reviewId, hidden: false });

describe('setReviewVisibility: ocultar (FR-032)', () => {
  it('oculta con motivo, deja quién y cuándo, y la reseña deja de contar en el promedio', async () => {
    const { course, review } = setup(4);
    expect(d.store.courses.get(course.id)).toMatchObject({ ratingSum: 6, ratingCount: 2 });
    const dto = await hide(review.id);
    expect(dto).toMatchObject({ id: review.id, hidden: true, hiddenReason: 'Lenguaje ofensivo' });
    expect(d.store.reviews.find((x) => x.id === review.id)).toMatchObject({
      hiddenBy: directorId,
      hiddenReason: 'Lenguaje ofensivo',
      hiddenAt: d.store.clock.now(),
    });
    expect(d.store.courses.get(course.id)).toMatchObject({ ratingSum: 2, ratingCount: 1 });
  });

  it('el motivo es obligatorio: vacío o solo espacios → VALIDATION_ERROR y no se oculta', async () => {
    const { review, course } = setup();
    for (const reason of [undefined, '', '   ']) {
      await expect(hideWithout(review.id, reason)).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
        details: [expect.objectContaining({ campo: 'reason' })],
      });
    }
    expect(d.store.reviews[0]!.hiddenAt).toBeNull();
    expect(d.store.courses.get(course.id)!.ratingCount).toBe(2);
  });

  it('SÍ invalida el listado y el detalle (con la categoría) y emite course.reviewed con la acción hidden', async () => {
    const { course, review } = setup();
    await hide(review.id);
    expect(d.store.outbox.rows.map((r) => r.kind)).toEqual(['cache', 'event']);
    expect(d.store.outbox.rows[0]!.payload).toMatchObject({
      list: true,
      slugs: [course.slug],
      categorySlug: course.category.slug,
      requestId: 'req-4',
    });
    expect(d.store.outbox.rows[1]!.payload).toMatchObject({
      type: 'course.reviewed',
      payload: {
        courseId: course.id,
        slug: course.slug,
        teacherId: 'docente-1',
        reviewId: review.id,
        action: 'hidden',
      },
    });
    expect(d.kick).toHaveBeenCalledTimes(1);
  });

  it('registra la auditoría con el valor anterior y el nuevo', async () => {
    const { review } = setup();
    await hide(review.id);
    expect(d.store.audit.entries).toEqual([
      expect.objectContaining({
        action: 'review.hidden',
        actorId: directorId,
        requestId: 'req-4',
        before: { hidden: false },
        after: { hidden: true, reason: 'Lenguaje ofensivo' },
      }),
    ]);
  });

  it('ocultar una reseña ya oculta → INVALID_STATE y el promedio no se descuenta dos veces', async () => {
    const { course, review } = setup();
    await hide(review.id);
    await expect(hide(review.id)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    expect(d.store.courses.get(course.id)).toMatchObject({ ratingSum: 2, ratingCount: 1 });
  });

  it('una reseña inexistente → NOT_FOUND', async () => {
    await expect(hide('no-existe')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('setReviewVisibility: volver a mostrar', () => {
  it('muestra de nuevo, borra el motivo y la reseña vuelve al promedio', async () => {
    const { course, review } = setup(4);
    await hide(review.id);
    const dto = await show(review.id);
    expect(dto).toMatchObject({ hidden: false });
    expect(d.store.reviews.find((x) => x.id === review.id)).toMatchObject({
      hiddenAt: null,
      hiddenBy: null,
      hiddenReason: null,
    });
    expect(d.store.courses.get(course.id)).toMatchObject({ ratingSum: 6, ratingCount: 2 });
    expect(d.store.audit.entries.map((e) => e.action)).toEqual(['review.hidden', 'review.shown']);
    expect(d.store.outbox.rows.at(-1)!.payload).toMatchObject({ payload: { action: 'shown' } });
  });

  it('mostrar una reseña visible → INVALID_STATE', async () => {
    const { review } = setup();
    await expect(show(review.id)).rejects.toMatchObject({ code: 'INVALID_STATE' });
  });
});
