import { CATEGORIES_VERSION_KEY, categoriesKey } from '../../cache-keys.js';
import type { CategoryDto } from '../../ports/catalog-read-model.js';
import type { PublicDeps } from './deps.js';

export async function listCategories(deps: PublicDeps) {
  const { value, hit } = await deps.cache.read<CategoryDto[]>({
    versionKey: CATEGORIES_VERSION_KEY,
    key: categoriesKey,
    load: () => deps.reads.listCategories(),
  });
  return { data: value, hit };
}
