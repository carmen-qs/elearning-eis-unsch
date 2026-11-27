import type { CachePayload } from '../../application/ports/outbox.js';

export type PurgeMode = 'url' | 'tag';

export interface PurgePlan {
  /** Lotes de URLs (la API del CDN admite pocas por llamada). Vacío en modo `tag`. */
  urlBatches: string[][];
  /** Etiquetas `Cache-Tag`. Vacío en modo `url`. */
  tags: string[];
}

/** La API de purga por URL de Cloudflare admite hasta 30 URLs por llamada. */
export const PURGE_BATCH_SIZE = 30;
const PREFIX = '/api/catalog';

const chunk = <T>(items: T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

/**
 * Calcula qué purgar del borde (research R-06). La purga por URL no puede enumerar las
 * combinaciones de filtros del listado: purga el listado conocido (`/courses`, páginas 2 y 3 y la
 * categoría del curso); el resto caduca por `s-maxage + swr`. La purga por etiqueta las cubre todas.
 */
export function buildPurgePlan(input: {
  mode: PurgeMode;
  publicBaseUrl: string;
  payload: Pick<CachePayload, 'list' | 'slugs' | 'categories' | 'categorySlug'>;
}): PurgePlan {
  const { mode, payload } = input;
  const slugs = payload.slugs ?? [];

  if (mode === 'tag') {
    const tags = [
      ...(payload.list || payload.categories ? ['catalog-list'] : []),
      ...slugs.map((s) => `course-${s}`),
    ];
    return { urlBatches: [], tags };
  }

  const base = `${input.publicBaseUrl.replace(/\/+$/, '')}${PREFIX}`;
  const urls: string[] = [];
  for (const slug of slugs) {
    const s = encodeURIComponent(slug);
    urls.push(`${base}/courses/${s}`, `${base}/courses/${s}/reviews`);
  }
  if (payload.list) {
    urls.push(`${base}/courses`, `${base}/courses?page=2`, `${base}/courses?page=3`);
    if (payload.categorySlug) {
      urls.push(`${base}/courses?category=${encodeURIComponent(payload.categorySlug)}`);
    }
  }
  if (payload.categories) urls.push(`${base}/categories`);
  return { urlBatches: chunk([...new Set(urls)], PURGE_BATCH_SIZE), tags: [] };
}
