import Link from 'next/link';
import { toPageQuery, type CatalogFilters } from '@/lib/catalog-query';

export function Pagination({
  filters,
  total,
  pageSize,
}: {
  filters: CatalogFilters;
  total: number;
  pageSize: number;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  const href = (p: number) => `/cursos${toPageQuery(filters, p)}`;
  return (
    <nav aria-label="Paginación" className="mt-6 flex items-center justify-between gap-4">
      {filters.page > 1 ? (
        <Link href={href(filters.page - 1)} rel="prev" className="font-semibold">
          ← Anterior
        </Link>
      ) : (
        <span aria-hidden="true" />
      )}
      <p className="text-sm" aria-current="page">
        Página {filters.page} de {pages}
      </p>
      {filters.page < pages ? (
        <Link href={href(filters.page + 1)} rel="next" className="font-semibold">
          Siguiente →
        </Link>
      ) : (
        <span aria-hidden="true" />
      )}
    </nav>
  );
}
