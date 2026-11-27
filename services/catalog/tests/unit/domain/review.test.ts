import { describe, expect, it } from 'vitest';
import {
  MAX_COMMENT_LENGTH,
  assertCanHide,
  assertCanShow,
  deltaOnCreate,
  deltaOnEdit,
  deltaOnHide,
  deltaOnShow,
  parseReview,
  reviewIssues,
} from '../../../src/domain/review.js';

const visible = { rating: 4, hiddenAt: null };
const hidden = { rating: 4, hiddenAt: new Date() };

describe('validación de la reseña (data-model.md reviews.rating, reviews.comment)', () => {
  it('acepta valoraciones enteras de 1 a 5 y un comentario con texto', () => {
    for (const rating of [1, 2, 3, 4, 5])
      expect(reviewIssues({ rating, comment: 'Muy bueno' })).toEqual([]);
  });

  it.each([0, 6, -1, 3.5, NaN, '4', null, undefined])(
    'rechaza la valoración %s con un mensaje en español',
    (rating) => {
      const issues = reviewIssues({ rating, comment: 'ok' });
      expect(issues).toEqual([
        expect.objectContaining({
          campo: 'rating',
          motivo: expect.stringMatching(/entero entre 1 y 5/),
        }),
      ]);
    },
  );

  it.each(['', '   ', '\n\t', undefined, null, 42])(
    'rechaza el comentario vacío o no textual (%j)',
    (comment) => {
      expect(reviewIssues({ rating: 5, comment })).toEqual([
        expect.objectContaining({ campo: 'comment', motivo: expect.stringMatching(/comentario/i) }),
      ]);
    },
  );

  it('el comentario admite hasta 2 000 caracteres (sin contar espacios de los extremos)', () => {
    expect(MAX_COMMENT_LENGTH).toBe(2000);
    expect(reviewIssues({ rating: 5, comment: 'x'.repeat(2000) })).toEqual([]);
    expect(reviewIssues({ rating: 5, comment: `  ${'x'.repeat(2000)}  ` })).toEqual([]);
    expect(reviewIssues({ rating: 5, comment: 'x'.repeat(2001) })[0]).toMatchObject({
      campo: 'comment',
      motivo: expect.stringMatching(/2 000/),
    });
  });

  it('acumula los errores de ambos campos', () => {
    expect(reviewIssues({ rating: 9, comment: '' })).toHaveLength(2);
  });

  it('parseReview recorta el comentario o lanza VALIDATION_ERROR con los detalles', () => {
    expect(parseReview({ rating: 4, comment: '  Buen curso  ' })).toEqual({
      rating: 4,
      comment: 'Buen curso',
    });
    expect(() => parseReview({ rating: 0, comment: '' })).toThrowError(
      expect.objectContaining({
        code: 'VALIDATION_ERROR',
        details: expect.arrayContaining([expect.objectContaining({ campo: 'rating' })]),
      }),
    );
  });
});

describe('efecto sobre courses.rating_sum y courses.rating_count (research R-13)', () => {
  it('crear suma la valoración y una reseña', () => {
    expect(deltaOnCreate(5)).toEqual({ sum: 5, count: 1 });
  });

  it('editar SUSTITUYE la valoración anterior: nunca se suma', () => {
    expect(deltaOnEdit(visible, 5)).toEqual({ sum: 1, count: 0 });
    expect(deltaOnEdit(visible, 2)).toEqual({ sum: -2, count: 0 });
    expect(deltaOnEdit(visible, 4)).toEqual({ sum: 0, count: 0 });
  });

  it('editar una reseña oculta no cambia el promedio (no cuenta)', () => {
    expect(deltaOnEdit(hidden, 1)).toEqual({ sum: 0, count: 0 });
  });

  it('ocultar resta la valoración y la reseña; mostrar las suma de nuevo', () => {
    expect(deltaOnHide(visible)).toEqual({ sum: -4, count: -1 });
    expect(deltaOnShow(hidden)).toEqual({ sum: 4, count: 1 });
  });

  it('ocultar una ya oculta, o mostrar una visible, no cambia nada', () => {
    expect(deltaOnHide(hidden)).toEqual({ sum: 0, count: 0 });
    expect(deltaOnShow(visible)).toEqual({ sum: 0, count: 0 });
  });

  it('ocultar y volver a mostrar deja el promedio como estaba', () => {
    const after = deltaOnHide(visible);
    const back = deltaOnShow(hidden);
    expect([after.sum + back.sum, after.count + back.count]).toEqual([0, 0]);
  });
});

describe('ocultar y mostrar solo en el estado contrario', () => {
  it('assertCanHide rechaza una reseña ya oculta; assertCanShow una visible (INVALID_STATE)', () => {
    expect(() => assertCanHide(visible)).not.toThrow();
    expect(() => assertCanHide(hidden)).toThrowError(
      expect.objectContaining({ code: 'INVALID_STATE' }),
    );
    expect(() => assertCanShow(hidden)).not.toThrow();
    expect(() => assertCanShow(visible)).toThrowError(
      expect.objectContaining({ code: 'INVALID_STATE' }),
    );
  });
});
