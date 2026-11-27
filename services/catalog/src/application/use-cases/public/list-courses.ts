import { canonicalQueryString, type CatalogQuery } from '../../../domain/catalog-query.js';
import { LIST_VERSION_KEY, listKey } from '../../cache-keys.js';
import type { CoursePageDto } from '../../ports/catalog-read-model.js';
import { withWindowState, type PublicDeps } from './deps.js';

/** FR-001…FR-006: listado público con búsqueda, filtros, orden y paginación (con caché). */
export async function listCourses(deps: PublicDeps, query: CatalogQuery) {
  const canonical = canonicalQueryString(query);
  const { value, hit } = await deps.cache.read<CoursePageDto>({
    versionKey: LIST_VERSION_KEY,
    key: (v) => listKey(v, canonical),
    load: async () => {
      const now = deps.clock.now();
      const page = await deps.reads.listCourses(query, now);
      return { ...page, items: page.items.map((c) => withWindowState(c, now)) };
    },
  });
  return { data: value, hit };
}
