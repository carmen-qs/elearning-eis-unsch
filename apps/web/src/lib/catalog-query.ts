export const SORTS = ['relevance', 'newest', 'rating', 'price_asc', 'price_desc'] as const;
export type Sort = (typeof SORTS)[number];
export const SORT_LABELS: Record<Sort, string> = {
  relevance: 'Relevancia',
  newest: 'Más recientes',
  rating: 'Mejor valorados',
  price_asc: 'Precio: menor a mayor',
  price_desc: 'Precio: mayor a menor',
};

export interface CatalogFilters {
  q?: string;
  category?: string;
  modality?: 'paid' | 'free_limited';
  /** Soles enteros en la interfaz. */
  minPrice?: number;
  maxPrice?: number;
  minRating?: number;
  sort: Sort;
  page: number;
}

type Raw = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

function int(v: string | undefined, min: number, max: number): number | undefined {
  if (v === undefined || v.trim() === '') return undefined;
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : undefined;
}

/** Lee la URL (siempre desconfiando): lo inválido se descarta en vez de romper la página. */
export function parseFilters(raw: Raw): CatalogFilters {
  const q = first(raw['q'])?.trim().slice(0, 100);
  const category = first(raw['category'])?.trim().slice(0, 80);
  const modality = first(raw['modality']);
  const rating = Number(first(raw['minRating']));
  const sort = first(raw['sort']) as Sort | undefined;
  const f: CatalogFilters = {
    sort: sort && SORTS.includes(sort) ? sort : 'relevance',
    page: int(first(raw['page']), 1, 200) ?? 1,
  };
  if (q) f.q = q;
  if (category) f.category = category;
  if (modality === 'paid' || modality === 'free_limited') f.modality = modality;
  const minPrice = int(first(raw['minPrice']), 0, 100_000);
  const maxPrice = int(first(raw['maxPrice']), 0, 100_000);
  if (minPrice !== undefined) f.minPrice = minPrice;
  if (maxPrice !== undefined) f.maxPrice = maxPrice;
  if (Number.isFinite(rating) && rating >= 1 && rating <= 5 && first(raw['minRating']))
    f.minRating = rating;
  return f;
}

/** Filtros → parámetros de la API del catálogo (precio en céntimos, valores por defecto omitidos). */
export function toApiQuery(f: CatalogFilters, pageSize = 12): string {
  const p = new URLSearchParams();
  if (f.q) p.set('q', f.q);
  if (f.category) p.set('category', f.category);
  if (f.modality) p.set('modality', f.modality);
  if (f.minPrice !== undefined) p.set('minPrice', String(f.minPrice * 100));
  if (f.maxPrice !== undefined) p.set('maxPrice', String(f.maxPrice * 100));
  if (f.minRating !== undefined) p.set('minRating', String(f.minRating));
  if (f.sort !== 'relevance') p.set('sort', f.sort);
  if (f.page > 1) p.set('page', String(f.page));
  p.set('pageSize', String(pageSize));
  return p.toString();
}

/** Filtros → query de la página (`/cursos?…`), útil para paginación y "limpiar". */
export function toPageQuery(f: Partial<CatalogFilters>, page?: number): string {
  const p = new URLSearchParams();
  if (f.q) p.set('q', f.q);
  if (f.category) p.set('category', f.category);
  if (f.modality) p.set('modality', f.modality);
  if (f.minPrice !== undefined) p.set('minPrice', String(f.minPrice));
  if (f.maxPrice !== undefined) p.set('maxPrice', String(f.maxPrice));
  if (f.minRating !== undefined) p.set('minRating', String(f.minRating));
  if (f.sort && f.sort !== 'relevance') p.set('sort', f.sort);
  const pg = page ?? f.page;
  if (pg && pg > 1) p.set('page', String(pg));
  const s = p.toString();
  return s ? `?${s}` : '';
}

export const hasActiveFilters = (f: CatalogFilters) =>
  Boolean(
    f.q ||
    f.category ||
    f.modality ||
    f.minPrice !== undefined ||
    f.maxPrice !== undefined ||
    f.minRating !== undefined,
  );
