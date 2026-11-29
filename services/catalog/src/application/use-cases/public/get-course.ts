import { courseVersionKey, detailKey } from '../../cache-keys.js';
import type { CourseDetailDto } from '../../ports/catalog-read-model.js';
import { withWindowState, type PublicDeps } from './deps.js';

/**
 * FR-002, FR-007: detalle de un curso publicado. `data` es `null` si no existe o no está publicado:
 * el modelo de lectura no distingue los casos, así que la respuesta no revela el motivo. La ausencia
 * también se cachea (caché negativa) para absorber barridos de slugs.
 */
export async function getCourse(deps: PublicDeps, slug: string) {
  const { value, hit } = await deps.cache.read<CourseDetailDto | null>({
    versionKey: courseVersionKey(slug),
    key: (v) => detailKey(slug, v),
    load: async () => {
      const course = await deps.reads.getCourse(slug);
      return course ? withWindowState(course, deps.clock.now()) : null;
    },
  });
  return { data: value, hit };
}
