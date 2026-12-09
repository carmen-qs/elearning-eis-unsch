import Link from 'next/link';
import { Suspense } from 'react';
import { CategoryChips } from '@/components/CategoryChips';
import { CourseGrid, CourseGridSkeleton } from '@/components/CourseCard';
import { DotField } from '@/components/DotField';
import { ErrorState } from '@/components/ErrorState';
import { accentButtonClass } from '@/components/ui';
import { ApiError } from '@/lib/api';
import { fetchCategories, fetchCourses } from '@/lib/catalog';

// Se renderiza en cada petición, pero los datos salen de la caché de 60 s de Next (DA-003).
export const dynamic = 'force-dynamic';

async function Latest() {
  try {
    const page = await fetchCourses({ sort: 'newest', page: 1 }, 6);
    if (page.items.length === 0) return <p>Pronto publicaremos los primeros cursos.</p>;
    return <CourseGrid courses={page.items} />;
  } catch (err) {
    return <ErrorState message={err instanceof ApiError ? err.message : undefined} retryHref="/" />;
  }
}

async function Categories() {
  try {
    const cats = await fetchCategories();
    if (cats.length === 0) return null;
    return (
      <section aria-labelledby="categorias" className="mt-10">
        <h2 id="categorias" className="text-2xl">
          Explora por categoría
        </h2>
        <CategoryChips
          className="mt-4"
          categories={cats}
          hrefFor={(slug) => (slug ? `/cursos?category=${encodeURIComponent(slug)}` : '/cursos')}
        />
      </section>
    );
  } catch {
    return null; // las categorías son un extra: sin ellas la página sigue sirviendo
  }
}

function Hero() {
  return (
    <section className="relative isolate overflow-hidden rounded-card bg-primary px-6 py-10 text-on-primary shadow-card sm:px-10 sm:py-14">
      <DotField className="-z-10 text-on-primary" />
      {/* círculos decorativos coral y ámbar */}
      <span
        aria-hidden="true"
        className="absolute -right-7 -top-7 -z-10 h-14 w-14 rounded-full bg-coral md:-right-10 md:-top-16 md:h-56 md:w-56"
      />
      <span
        aria-hidden="true"
        className="absolute -bottom-20 right-24 -z-10 hidden h-44 w-44 rounded-full bg-amber md:block"
      />
      <span
        aria-hidden="true"
        className="absolute bottom-10 right-10 -z-10 hidden h-10 w-10 rounded-full border-4 border-coral md:block"
      />
      <div className="max-w-2xl">
        <p className="text-sm font-semibold uppercase tracking-widest">
          Escuela de Ingeniería de Sistemas · UNSCH
        </p>
        <h1 className="mt-3 text-4xl leading-tight tracking-tight sm:text-5xl">
          Aprende con la Escuela de Ingeniería de Sistemas
        </h1>
        <p className="mt-4 text-lg">
          Cursos en video con progreso, asistente de IA por clase y certificados verificables.
        </p>
        <form
          method="get"
          action="/cursos"
          role="search"
          className="mt-8 flex flex-col gap-3 rounded-card bg-surface p-2 shadow-card sm:flex-row"
        >
          <input
            type="search"
            name="q"
            aria-label="Buscar cursos"
            placeholder="¿Qué quieres aprender? SQL, Python, redes…"
            maxLength={100}
            className="min-h-14 w-full flex-1 rounded-btn bg-surface px-4 text-lg text-ink placeholder:text-muted"
          />
          <button type="submit" className={`${accentButtonClass} min-h-14 px-7 text-lg`}>
            Buscar
          </button>
        </form>
        <p className="mt-5">
          <Link
            href="/cursos"
            className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-on-primary underline-offset-4"
          >
            Explorar los cursos <span aria-hidden="true">→</span>
          </Link>
        </p>
      </div>
    </section>
  );
}

export default function Home() {
  return (
    <>
      <Hero />
      <Suspense fallback={null}>
        <Categories />
      </Suspense>
      <section aria-labelledby="recientes" className="mt-10">
        <h2 id="recientes" className="text-2xl">
          Cursos recientes
        </h2>
        <div className="mt-4">
          <Suspense fallback={<CourseGridSkeleton />}>
            <Latest />
          </Suspense>
        </div>
      </section>
    </>
  );
}
