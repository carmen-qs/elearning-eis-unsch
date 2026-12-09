import Link from 'next/link';
import { Suspense } from 'react';
import type { Metadata } from 'next';
import { CourseGrid, CourseGridSkeleton } from '@/components/CourseCard';
import { ErrorState } from '@/components/ErrorState';
import { Filters } from '@/components/Filters';
import { Pagination } from '@/components/Pagination';
import { PageTitle } from '@/components/ui';
import { ApiError } from '@/lib/api';
import { fetchCategories, fetchCourses } from '@/lib/catalog';
import {
  hasActiveFilters,
  parseFilters,
  toPageQuery,
  type CatalogFilters,
} from '@/lib/catalog-query';

export const metadata: Metadata = { title: 'Cursos' };
const PAGE_SIZE = 12;

async function Results({ filters }: { filters: CatalogFilters }) {
  const result = await fetchCourses(filters, PAGE_SIZE).then(
    (page) => ({ page }) as const,
    (err: unknown) => ({ error: err instanceof ApiError ? err.message : undefined }) as const,
  );
  if ('error' in result)
    return <ErrorState message={result.error} retryHref={`/cursos${toPageQuery(filters)}`} />;
  return (
    <>
      <h2 id="resultados" aria-live="polite" className="text-lg font-semibold">
        {result.page.total === 0
          ? 'Sin resultados'
          : `${result.page.total} ${result.page.total === 1 ? 'curso' : 'cursos'}`}
      </h2>
      {result.page.items.length === 0 ? (
        <div className="mt-4 rounded-card border border-line bg-surface shadow-card p-6">
          <p className="font-semibold">No encontramos cursos con esos criterios.</p>
          <p className="mt-1">Prueba con otras palabras o quita algunos filtros.</p>
          {hasActiveFilters(filters) ? (
            <Link href="/cursos" className="mt-3 inline-block font-semibold">
              Limpiar todos los filtros
            </Link>
          ) : null}
        </div>
      ) : (
        <div className="mt-4">
          <CourseGrid courses={result.page.items} />
        </div>
      )}
      <Pagination filters={filters} total={result.page.total} pageSize={PAGE_SIZE} />
    </>
  );
}

export default async function CoursesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const filters = parseFilters(await searchParams);
  const categories = await fetchCategories().catch(() => []);
  return (
    <div>
      <PageTitle>Cursos</PageTitle>
      <div className="mt-6 grid gap-6 lg:grid-cols-[18rem_1fr]">
        <aside aria-label="Filtros">
          <Filters filters={filters} categories={categories} />
        </aside>
        <section aria-labelledby="resultados">
          <Suspense key={JSON.stringify(filters)} fallback={<CourseGridSkeleton />}>
            <Results filters={filters} />
          </Suspense>
        </section>
      </div>
    </div>
  );
}
