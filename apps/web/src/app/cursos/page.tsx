import Link from 'next/link';
import { Suspense } from 'react';
import type { Metadata } from 'next';
import { CategoryChips } from '@/components/CategoryChips';
import { CourseGrid, CourseGridSkeleton } from '@/components/CourseCard';
import { ErrorState } from '@/components/ErrorState';
import { Filters } from '@/components/Filters';
import { Pagination } from '@/components/Pagination';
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
        <div className="mt-4 rounded-card border border-line bg-surface p-6 shadow-card">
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
  const chipHref = (slug: string | null) => {
    const q = new URLSearchParams();
    if (filters.q) q.set('q', filters.q);
    if (slug) q.set('category', slug);
    const qs = q.toString();
    return qs ? `/cursos?${qs}` : '/cursos';
  };
  return (
    <div>
      <div className="relative isolate overflow-hidden rounded-card bg-primary px-6 py-8 text-on-primary shadow-card sm:px-10">
        <span
          aria-hidden="true"
          className="absolute -right-6 -top-6 -z-10 h-12 w-12 rounded-full bg-coral sm:-right-8 sm:-top-12 sm:h-36 sm:w-36"
        />
        <span
          aria-hidden="true"
          className="absolute -bottom-12 right-40 -z-10 hidden h-24 w-24 rounded-full bg-amber sm:block"
        />
        <h1 className="text-3xl tracking-tight sm:text-4xl">Cursos</h1>
        <p className="mt-2 max-w-xl text-lg">
          Busca, filtra por categoría y encuentra tu próximo curso.
        </p>
      </div>
      <CategoryChips
        className="mt-6"
        categories={categories}
        selected={filters.category}
        hrefFor={chipHref}
      />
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
