import { beforeEach, describe, expect, it } from 'vitest';
import { createReview } from '../../../src/application/use-cases/reviews/create-review.js';
import { getMyReview } from '../../../src/application/use-cases/reviews/get-my-review.js';
import { updateMyReview } from '../../../src/application/use-cases/reviews/update-my-review.js';
import { makeReviews, student } from '../../support/review-deps.js';

let r: ReturnType<typeof makeReviews>;
beforeEach(() => {
  r = makeReviews();
});

const published = () => r.store.seedCourse({ status: 'published', teacherId: 'docente-1' });
const create = (slug: string, rating = 5, comment = 'Muy bueno') =>
  createReview(r.deps, { student, requestId: 'req-5', slug, rating, comment });

describe('createReview (FR-022, FR-023)', () => {
  it('un estudiante inscrito deja su reseña: queda con su nombre del claim y suma a la valoración', async () => {
    const c = published();
    r.enrollments.enroll(c.id, student.id);
    const dto = await create(c.slug, 4, '  Buen curso  ');
    expect(dto).toMatchObject({
      rating: 4,
      comment: 'Buen curso',
      authorName: 'Luis Soto',
      editedAt: null,
      hidden: false,
    });
    expect(r.store.reviews).toEqual([
      expect.objectContaining({ courseId: c.id, studentId: student.id, authorName: 'Luis Soto' }),
    ]);
    expect(r.store.courses.get(c.id)).toMatchObject({ ratingSum: 4, ratingCount: 1 });
  });

  it('un estudiante NO inscrito recibe NOT_ENROLLED y no se escribe nada', async () => {
    const c = published();
    await expect(create(c.slug)).rejects.toMatchObject({ code: 'NOT_ENROLLED' });
    expect(r.store.reviews).toHaveLength(0);
    expect(r.store.courses.get(c.id)!.ratingCount).toBe(0);
    expect(r.store.outbox.rows).toHaveLength(0);
  });

  it.each(['draft', 'in_review', 'rejected'] as const)(
    'un curso %s responde NOT_FOUND como si no existiera',
    async (status) => {
      const c = r.store.seedCourse({ status });
      r.enrollments.enroll(c.id, student.id);
      await expect(create(c.slug)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    },
  );

  it('un curso inexistente → NOT_FOUND', async () => {
    await expect(create('no-existe-123456')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('solo una reseña por estudiante y curso: la segunda recibe REVIEW_EXISTS y no cuenta dos veces', async () => {
    const c = published();
    r.enrollments.enroll(c.id, student.id);
    await create(c.slug, 5);
    await expect(create(c.slug, 1)).rejects.toMatchObject({
      code: 'REVIEW_EXISTS',
      message: expect.stringMatching(/edita/i),
    });
    expect(r.store.reviews).toHaveLength(1);
    expect(r.store.courses.get(c.id)).toMatchObject({ ratingSum: 5, ratingCount: 1 });
  });

  it('dos estudiantes distintos pueden reseñar el mismo curso', async () => {
    const c = published();
    r.enrollments.enroll(c.id, student.id);
    r.enrollments.enroll(c.id, 'est-2');
    await create(c.slug, 5);
    await createReview(r.deps, {
      student: { id: 'est-2', name: 'Ana' },
      requestId: 'r',
      slug: c.slug,
      rating: 3,
      comment: 'Regular',
    });
    expect(r.store.courses.get(c.id)).toMatchObject({ ratingSum: 8, ratingCount: 2 });
  });

  it('valida la valoración y el comentario antes de tocar nada (mensajes en español)', async () => {
    const c = published();
    r.enrollments.enroll(c.id, student.id);
    await expect(create(c.slug, 6, '')).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      details: [
        expect.objectContaining({ campo: 'rating' }),
        expect.objectContaining({ campo: 'comment' }),
      ],
    });
    expect(r.store.reviews).toHaveLength(0);
  });

  it('encola course.reviewed (acción created) pero NO invalida el listado ni el detalle (se actualiza por TTL)', async () => {
    const c = published();
    r.enrollments.enroll(c.id, student.id);
    const dto = await create(c.slug, 5);
    expect(r.store.outbox.rows.map((row) => row.kind)).toEqual(['event']);
    expect(r.store.outbox.rows[0]!.payload).toMatchObject({
      type: 'course.reviewed',
      requestId: 'req-5',
      payload: {
        courseId: c.id,
        slug: c.slug,
        teacherId: 'docente-1',
        reviewId: dto.id,
        rating: 5,
        action: 'created',
      },
    });
    expect(JSON.stringify(r.store.outbox.rows[0]!.payload)).not.toMatch(/Muy bueno|Luis Soto/); // sin comentario ni nombre
    expect(r.kick).toHaveBeenCalledTimes(1);
  });
});

describe('updateMyReview (FR-023)', () => {
  const setup = async () => {
    const c = published();
    r.enrollments.enroll(c.id, student.id);
    const first = await create(c.slug, 5, 'Excelente');
    r.store.outbox.rows.length = 0;
    return { c, first };
  };
  const update = (slug: string, rating: number, comment: string) =>
    updateMyReview(r.deps, { student, requestId: 'req-6', slug, rating, comment });

  it('edita valoración y comentario, indica que fue editada y SUSTITUYE la valoración anterior en el promedio', async () => {
    const { c, first } = await setup();
    const dto = await update(c.slug, 2, 'Cambié de opinión');
    expect(dto).toMatchObject({
      id: first.id,
      rating: 2,
      comment: 'Cambié de opinión',
      hidden: false,
    });
    expect(dto.editedAt).toBe(r.store.clock.now().toISOString());
    expect(r.store.courses.get(c.id)).toMatchObject({ ratingSum: 2, ratingCount: 1 });
    expect(r.store.reviews).toHaveLength(1);
  });

  it('encola course.reviewed con la acción edited y tampoco invalida el listado', async () => {
    const { c } = await setup();
    await update(c.slug, 3, 'Regular');
    expect(r.store.outbox.rows.map((row) => row.kind)).toEqual(['event']);
    expect(r.store.outbox.rows[0]!.payload).toMatchObject({
      payload: { action: 'edited', rating: 3 },
    });
  });

  it('sin reseña previa → NOT_FOUND', async () => {
    const c = published();
    await expect(update(c.slug, 3, 'x')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('un curso que ya no es público → NOT_FOUND', async () => {
    const { c } = await setup();
    r.store.courses.get(c.id)!.status = 'draft';
    await expect(update(c.slug, 3, 'x')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('valida la entrada y no cambia nada si es inválida', async () => {
    const { c } = await setup();
    await expect(update(c.slug, 0, 'bien')).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(r.store.courses.get(c.id)).toMatchObject({ ratingSum: 5, ratingCount: 1 });
  });

  it('editar una reseña oculta por la Dirección no cambia el promedio y sigue oculta', async () => {
    const c = published();
    r.enrollments.enroll(c.id, student.id);
    r.store.seedReview({
      courseId: c.id,
      studentId: student.id,
      rating: 5,
      hiddenAt: new Date(),
      hiddenBy: 'dir-1',
      hiddenReason: 'Ofensiva',
    });
    const dto = await update(c.slug, 1, 'Corregida');
    expect(dto).toMatchObject({ rating: 1, hidden: true });
    expect(dto.hiddenReason).toBeUndefined(); // el motivo solo lo ve la Dirección
    expect(r.store.courses.get(c.id)).toMatchObject({ ratingSum: 0, ratingCount: 0 });
  });
});

describe('getMyReview', () => {
  it('devuelve la reseña propia, también si está oculta (con su estado, sin el motivo)', async () => {
    const c = published();
    r.store.seedReview({
      courseId: c.id,
      studentId: student.id,
      rating: 3,
      hiddenAt: new Date(),
      hiddenBy: 'dir-1',
      hiddenReason: 'Ofensiva',
    });
    const dto = await getMyReview(r.deps, { studentId: student.id, slug: c.slug });
    expect(dto).toMatchObject({ rating: 3, hidden: true });
    expect(dto.hiddenReason).toBeUndefined();
  });

  it('sin reseña, o un curso inexistente o no público → NOT_FOUND', async () => {
    const c = published();
    await expect(
      getMyReview(r.deps, { studentId: student.id, slug: c.slug }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      getMyReview(r.deps, { studentId: student.id, slug: 'no-existe-123456' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const draft = r.store.seedCourse({ status: 'draft' });
    r.store.seedReview({ courseId: draft.id, studentId: student.id });
    await expect(
      getMyReview(r.deps, { studentId: student.id, slug: draft.slug }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('nunca devuelve la reseña de otra persona', async () => {
    const c = published();
    r.store.seedReview({ courseId: c.id, studentId: 'otro-estudiante' });
    await expect(
      getMyReview(r.deps, { studentId: student.id, slug: c.slug }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
