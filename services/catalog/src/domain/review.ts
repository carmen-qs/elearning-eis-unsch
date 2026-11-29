import { DomainError } from './errors.js';
import type { Issue } from './course.js';

/** `data-model.md` `reviews.comment` (hasta 2 000 caracteres). */
export const MAX_COMMENT_LENGTH = 2000;
/** `data-model.md` `reviews.hidden_reason` (hasta 500). */
export const MAX_HIDDEN_REASON_LENGTH = 500;

/** Reseña de un estudiante inscrito sobre un curso (`data-model.md` `reviews.*`). */
export interface Review {
  id: string;
  courseId: string;
  studentId: string;
  authorName: string;
  /** Entero de 1 a 5 (`reviews.rating`). */
  rating: number;
  comment: string;
  createdAt: Date;
  /** Se informa al editar ("indica que fue editada"). */
  editedAt: Date | null;
  /** Oculta por la Dirección si no es nulo (`reviews.hidden_at`). */
  hiddenAt: Date | null;
  hiddenBy: string | null;
  hiddenReason: string | null;
}

/** FR-022, FR-025: valoración entera 1–5 y comentario no vacío con tope de longitud. */
export function reviewIssues(input: { rating: unknown; comment: unknown }): Issue[] {
  const issues: Issue[] = [];
  const r = input.rating;
  if (typeof r !== 'number' || !Number.isInteger(r) || r < 1 || r > 5) {
    issues.push({ campo: 'rating', motivo: 'La valoración debe ser un número entero entre 1 y 5' });
  }
  const c = input.comment;
  if (typeof c !== 'string' || c.trim() === '') {
    issues.push({ campo: 'comment', motivo: 'Escribe un comentario' });
  } else if (c.trim().length > MAX_COMMENT_LENGTH) {
    issues.push({
      campo: 'comment',
      motivo: 'El comentario no puede superar 2 000 caracteres',
    });
  }
  return issues;
}

/** Valida y normaliza (comentario recortado) o lanza `VALIDATION_ERROR` con un mensaje por campo. */
export function parseReview(input: { rating: unknown; comment: unknown }): {
  rating: number;
  comment: string;
} {
  const issues = reviewIssues(input);
  if (issues.length > 0)
    throw new DomainError('VALIDATION_ERROR', 'Los datos enviados no son válidos', issues);
  return { rating: input.rating as number, comment: (input.comment as string).trim() };
}

/**
 * Efecto de una operación sobre `courses.rating_sum` y `courses.rating_count` (research R-13). Solo
 * las reseñas **visibles** cuentan. Se aplica como incremento atómico en la misma transacción, nunca
 * leyendo y reescribiendo (así reseñas simultáneas no pierden actualizaciones).
 */
export interface RatingDelta {
  sum: number;
  count: number;
}

const NONE: RatingDelta = { sum: 0, count: 0 };

export const deltaOnCreate = (rating: number): RatingDelta => ({ sum: rating, count: 1 });

/** Editar sustituye la valoración anterior (nunca se suma); una reseña oculta no cuenta. */
export const deltaOnEdit = (
  review: Pick<Review, 'rating' | 'hiddenAt'>,
  newRating: number,
): RatingDelta => (review.hiddenAt ? NONE : { sum: newRating - review.rating, count: 0 });

export const deltaOnHide = (review: Pick<Review, 'rating' | 'hiddenAt'>): RatingDelta =>
  review.hiddenAt ? NONE : { sum: -review.rating, count: -1 };

export const deltaOnShow = (review: Pick<Review, 'rating' | 'hiddenAt'>): RatingDelta =>
  review.hiddenAt ? { sum: review.rating, count: 1 } : NONE;

export const isHidden = (review: Pick<Review, 'hiddenAt'>) => review.hiddenAt !== null;

/** Ocultar o volver a mostrar solo tiene sentido en el estado contrario. */
export function assertCanHide(review: Pick<Review, 'hiddenAt'>): void {
  if (review.hiddenAt) throw new DomainError('INVALID_STATE', 'La reseña ya está oculta');
}
export function assertCanShow(review: Pick<Review, 'hiddenAt'>): void {
  if (!review.hiddenAt) throw new DomainError('INVALID_STATE', 'La reseña ya es visible');
}
