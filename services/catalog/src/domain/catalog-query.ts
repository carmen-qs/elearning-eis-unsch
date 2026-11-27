/** Consulta pública del catálogo (FR-004…FR-009): validación, valores por defecto y clave canónica. */
export const SORTS = ['relevance', 'newest', 'rating', 'price_asc', 'price_desc'] as const;
export type Sort = (typeof SORTS)[number];
export const MODALITIES = ['paid', 'free_limited'] as const;
export type Modality = (typeof MODALITIES)[number];

export const DEFAULT_PAGE_SIZE = 12;
export const MAX_PAGE_SIZE = 50;
export const MAX_PAGE = 200;
export const MAX_SEARCH_LENGTH = 100;

export interface CatalogQuery {
  /** Texto de búsqueda ya recortado. */
  q?: string;
  category?: string;
  /** Céntimos de PEN. Un curso gratuito cuenta como precio 0. */
  minPrice?: number;
  maxPrice?: number;
  modality?: Modality;
  minRating?: number;
  sort: Sort;
  page: number;
  pageSize: number;
}

export interface QueryIssue {
  field: string;
  message: string;
}

export type ParseResult = { ok: true; query: CatalogQuery } | { ok: false; issues: QueryIssue[] };

const KNOWN = [
  'q',
  'category',
  'minPrice',
  'maxPrice',
  'modality',
  'minRating',
  'sort',
  'page',
  'pageSize',
];
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Un parámetro ausente o vacío equivale a no informado; uno repetido o no textual es un error. */
function single(
  raw: Record<string, unknown>,
  field: string,
  issues: QueryIssue[],
): string | undefined {
  const v = raw[field];
  if (v === undefined || v === '') return undefined;
  if (typeof v !== 'string') {
    issues.push({ field, message: `Indica un solo valor para «${field}»` });
    return undefined;
  }
  return v;
}

function intInRange(
  value: string | undefined,
  field: string,
  min: number,
  max: number,
  message: string,
  issues: QueryIssue[],
): number | undefined {
  if (value === undefined) return undefined;
  if (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max) {
    issues.push({ field, message });
    return undefined;
  }
  return Number(value);
}

/** Valida `page` y `pageSize` (también las reseñas). */
export function parsePageParams(
  raw: Record<string, unknown>,
): { ok: true; page: number; pageSize: number } | { ok: false; issues: QueryIssue[] } {
  const issues: QueryIssue[] = [];
  for (const key of Object.keys(raw)) {
    if (key !== 'page' && key !== 'pageSize')
      issues.push({ field: key, message: 'Parámetro no reconocido' });
  }
  const page = intInRange(
    single(raw, 'page', issues),
    'page',
    1,
    MAX_PAGE,
    `La página debe ser un entero entre 1 y ${MAX_PAGE}`,
    issues,
  );
  const pageSize = intInRange(
    single(raw, 'pageSize', issues),
    'pageSize',
    1,
    MAX_PAGE_SIZE,
    `El tamaño de página debe ser un entero entre 1 y ${MAX_PAGE_SIZE}`,
    issues,
  );
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, page: page ?? 1, pageSize: pageSize ?? DEFAULT_PAGE_SIZE };
}

/** Convierte los parámetros de la URL (todos cadenas) en una consulta validada. */
export function parseCatalogQuery(raw: Record<string, unknown>): ParseResult {
  const issues: QueryIssue[] = [];
  for (const key of Object.keys(raw)) {
    if (!KNOWN.includes(key)) issues.push({ field: key, message: 'Parámetro no reconocido' });
  }

  const qRaw = single(raw, 'q', issues)?.trim();
  if (qRaw && qRaw.length > MAX_SEARCH_LENGTH) {
    issues.push({
      field: 'q',
      message: `La búsqueda no puede superar ${MAX_SEARCH_LENGTH} caracteres`,
    });
  }
  const q = qRaw ? qRaw : undefined;

  const categoryRaw = single(raw, 'category', issues);
  let category: string | undefined;
  if (categoryRaw !== undefined) {
    if (categoryRaw.length > 80 || !SLUG.test(categoryRaw)) {
      issues.push({
        field: 'category',
        message: 'La categoría no es válida (usa su identificador, p. ej. «bases-de-datos»)',
      });
    } else category = categoryRaw;
  }

  const priceMsg = (what: string) =>
    `El precio ${what} debe ser un entero en céntimos mayor o igual que 0`;
  const minPrice = intInRange(
    single(raw, 'minPrice', issues),
    'minPrice',
    0,
    Number.MAX_SAFE_INTEGER,
    priceMsg('mínimo'),
    issues,
  );
  const maxPrice = intInRange(
    single(raw, 'maxPrice', issues),
    'maxPrice',
    0,
    Number.MAX_SAFE_INTEGER,
    priceMsg('máximo'),
    issues,
  );
  if (minPrice !== undefined && maxPrice !== undefined && minPrice > maxPrice) {
    issues.push({
      field: 'minPrice',
      message: 'El precio mínimo no puede ser mayor que el máximo',
    });
  }

  const modalityRaw = single(raw, 'modality', issues);
  let modality: Modality | undefined;
  if (modalityRaw !== undefined) {
    if ((MODALITIES as readonly string[]).includes(modalityRaw)) modality = modalityRaw as Modality;
    else
      issues.push({
        field: 'modality',
        message: `La modalidad debe ser «${MODALITIES.join('» o «')}»`,
      });
  }

  const ratingRaw = single(raw, 'minRating', issues);
  let minRating: number | undefined;
  if (ratingRaw !== undefined) {
    const n = /^\d+(\.\d+)?$/.test(ratingRaw) ? Number(ratingRaw) : NaN;
    if (Number.isNaN(n) || n < 1 || n > 5)
      issues.push({
        field: 'minRating',
        message: 'La valoración mínima debe ser un número entre 1 y 5',
      });
    else minRating = n;
  }

  const sortRaw = single(raw, 'sort', issues);
  let sort: Sort | undefined;
  if (sortRaw !== undefined) {
    if ((SORTS as readonly string[]).includes(sortRaw)) sort = sortRaw as Sort;
    else issues.push({ field: 'sort', message: `El orden debe ser uno de: ${SORTS.join(', ')}` });
  }
  if (sort === 'relevance' && !q) {
    issues.push({
      field: 'sort',
      message: 'El orden por relevancia solo está disponible al buscar texto',
    });
  }

  const pageParams = parsePageParams({ page: raw['page'], pageSize: raw['pageSize'] });
  if (!pageParams.ok) issues.push(...pageParams.issues);

  if (issues.length > 0 || !pageParams.ok) return { ok: false, issues };
  return {
    ok: true,
    query: {
      ...(q ? { q } : {}),
      ...(category ? { category } : {}),
      ...(minPrice !== undefined ? { minPrice } : {}),
      ...(maxPrice !== undefined ? { maxPrice } : {}),
      ...(modality ? { modality } : {}),
      ...(minRating !== undefined ? { minRating } : {}),
      sort: sort ?? defaultSort(q),
      page: pageParams.page,
      pageSize: pageParams.pageSize,
    },
  };
}

const defaultSort = (q: string | undefined): Sort => (q ? 'relevance' : 'newest');

/**
 * Cadena canónica de la consulta: parámetros ordenados alfabéticamente, sin valores por defecto y
 * con el texto normalizado. Dos URLs equivalentes dan la misma cadena (clave de caché).
 */
export function canonicalQueryString(query: CatalogQuery): string {
  const parts: Array<[string, string]> = [];
  if (query.category) parts.push(['category', query.category]);
  if (query.maxPrice !== undefined) parts.push(['maxPrice', String(query.maxPrice)]);
  if (query.minPrice !== undefined) parts.push(['minPrice', String(query.minPrice)]);
  if (query.minRating !== undefined) parts.push(['minRating', String(query.minRating)]);
  if (query.modality) parts.push(['modality', query.modality]);
  if (query.page !== 1) parts.push(['page', String(query.page)]);
  if (query.pageSize !== DEFAULT_PAGE_SIZE) parts.push(['pageSize', String(query.pageSize)]);
  if (query.q) parts.push(['q', query.q.toLowerCase().replace(/\s+/g, ' ')]);
  if (query.sort !== defaultSort(query.q)) parts.push(['sort', query.sort]);
  return parts.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
}
