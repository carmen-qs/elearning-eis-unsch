import Image from 'next/image';
import Link from 'next/link';
import { Suspense } from 'react';
import { CategoryChips } from '@/components/CategoryChips';
import { CourseGrid, CourseGridSkeleton } from '@/components/CourseCard';
import { DotField } from '@/components/DotField';
import { ErrorState } from '@/components/ErrorState';
import { RotatingWord } from '@/components/RotatingWord';
import { buttonClass } from '@/components/ui';
import { ApiError } from '@/lib/api';
import { fetchCategories, fetchCourses } from '@/lib/catalog';
import letrero from '../../public/img/ing-sistemas.jpg';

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
        <p className="etiqueta text-link">Catálogo</p>
        <h2 id="categorias" className="mt-2 text-3xl sm:text-4xl">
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

const HERO_WORDS = [
  'tecnología',
  'SQL',
  'Python',
  'redes',
  'inteligencia artificial',
  'ciberseguridad',
];

/** Hero siempre oscuro (`data-theme="dark"`): foto del letrero de la Escuela, partículas doradas y título animado. */
function Hero() {
  return (
    <section
      data-theme="dark"
      className="relative isolate -mx-4 -mt-8 overflow-hidden border-b border-line bg-bg text-ink sm:mx-0 sm:mt-0 sm:rounded-card sm:border"
    >
      <Image
        data-testid="hero-foto"
        src={letrero}
        alt=""
        fill
        priority
        sizes="(min-width: 1152px) 1152px, 100vw"
        className="-z-20 scale-105 object-cover object-[50%_70%] blur-[1.5px]"
      />
      {/* velo oscuro para que el texto se lea sobre la foto */}
      <div
        aria-hidden="true"
        className="absolute inset-0 -z-10 bg-gradient-to-r from-bg via-bg/85 to-bg/40"
      />
      <div
        aria-hidden="true"
        className="absolute inset-0 -z-10 bg-gradient-to-t from-bg via-transparent to-bg/30"
      />
      <DotField className="-z-10 text-gold" />
      <div className="relative max-w-3xl px-6 py-16 sm:px-12 sm:py-24">
        <p className="etiqueta text-link">Escuela Profesional de Ingeniería de Sistemas · UNSCH</p>
        <h1 className="mt-5 text-5xl leading-[1.05] tracking-tight sm:text-7xl">
          Aprende <RotatingWord words={HERO_WORDS} />
          <span className="block">con la Escuela de Ingeniería de Sistemas</span>
        </h1>
        <p className="mt-6 max-w-xl text-lg text-muted">
          Cursos en video con progreso, asistente de IA por clase y certificados verificables.
        </p>
        <form
          method="get"
          action="/cursos"
          role="search"
          className="mt-9 flex max-w-xl flex-col gap-2 rounded-card border border-line bg-surface/90 p-2 shadow-glow backdrop-blur sm:flex-row"
        >
          <input
            type="search"
            name="q"
            aria-label="Buscar cursos"
            placeholder="¿Qué quieres aprender? SQL, Python, redes…"
            maxLength={100}
            className="min-h-14 w-full flex-1 rounded-btn bg-transparent px-4 text-lg text-ink placeholder:text-muted"
          />
          <button type="submit" className={`${buttonClass} min-h-14 px-8 text-lg tracking-wide`}>
            Buscar
          </button>
        </form>
        <p className="mt-6">
          <Link
            href="/cursos"
            className="inline-flex min-h-11 items-center gap-2 font-semibold text-link underline-offset-4"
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
        <p className="etiqueta text-link">Novedades</p>
        <h2 id="recientes" className="mt-2 text-3xl sm:text-4xl">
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
