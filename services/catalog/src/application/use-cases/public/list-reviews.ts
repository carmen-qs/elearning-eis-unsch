import { courseVersionKey, reviewsKey } from '../../cache-keys.js';
import type { ReviewPageDto } from '../../ports/catalog-read-model.js';
import type { PublicDeps } from './deps.js';

/** FR-026: reseñas visibles de un curso publicado (`null` si el curso no es público). */
export async function listReviews(deps: PublicDeps, slug: string, page: number, pageSize: number) {
  const { value, hit } = await deps.cache.read<ReviewPageDto | null>({
    versionKey: courseVersionKey(slug),
    key: (v) => reviewsKey(slug, v, page, pageSize),
    load: () => deps.reads.listReviews(slug, page, pageSize),
  });
  return { data: value, hit };
}
