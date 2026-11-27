export interface Rating {
  /** Un decimal; `null` si no hay reseñas visibles ("Sin valoraciones", nunca 0). */
  average: number | null;
  count: number;
}

/** `data-model.md` `courses.rating_sum`, `courses.rating_count` (solo reseñas visibles). */
export function presentRating(sum: number, count: number): Rating {
  if (count <= 0) return { average: null, count: 0 };
  return { average: Math.round((sum / count) * 10) / 10, count };
}
