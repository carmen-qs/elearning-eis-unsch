import Link from 'next/link';
import { Suspense } from 'react';
import { CourseGrid, CourseGridSkeleton } from '@/components/CourseCard';
import { ErrorState } from '@/components/ErrorState';
import { buttonClass } from '@/components/ui';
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
        <h2 id="categorias" className="text-2xl font-bold">
          Categorías
        </h2>
        <ul className="mt-3 flex flex-wrap gap-2">
          {cats.map((c) => (
            <li key={c.id}>
              <Link
                href={`/cursos?category=${encodeURIComponent(c.slug)}`}
                className="inline-block rounded-full border border-[var(--brand)] bg-white px-4 py-2 font-medium no-underline hover:bg-[var(--brand-soft)]"
              >
                {c.name}
              </Link>
            </li>
          ))}
        </ul>
      </section>
    );
  } catch {
    return null; // las categorías son un extra: sin ellas la página sigue sirviendo
  }
}

export default function Home() {
  return (
    <>
      <section className="rounded-xl bg-[var(--brand)] p-8 text-white">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
          Aprende con la Escuela de Ingeniería de Sistemas
        </h1>
        <p className="mt-3 max-w-2xl text-lg">
          Cursos en video con progreso, asistente de IA por clase y certificados verificables.
        </p>
        <Link
          href="/cursos"
          className={`${buttonClass} mt-6 bg-white !text-[var(--brand)] no-underline hover:bg-slate-100`}
        >
          Explorar los cursos
        </Link>
      </section>
      <section aria-labelledby="recientes" className="mt-10">
        <h2 id="recientes" className="text-2xl font-bold">
          Cursos recientes
        </h2>
        <div className="mt-4">
          <Suspense fallback={<CourseGridSkeleton />}>
            <Latest />
          </Suspense>
        </div>
      </section>
      <Suspense fallback={null}>
        <Categories />
      </Suspense>
    </>
  );
}
