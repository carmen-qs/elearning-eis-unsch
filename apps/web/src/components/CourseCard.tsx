import Link from 'next/link';
import { TONE_CLASS, categoryStyle } from '@/lib/category-style';
import { formatDate, formatDuration, formatPrice, formatRating } from '@/lib/format';
import type { CourseSummary } from '@/lib/types';
import { CategoryIcon, StarIcon } from './CategoryIcon';
import { buttonClass } from './ui';

export function priceLabel(
  c: Pick<CourseSummary, 'modality' | 'priceCents' | 'accessWindow'>,
): string {
  if (c.modality === 'free_limited') {
    return c.accessWindow
      ? `Gratis hasta el ${formatDate(c.accessWindow.end)}`
      : 'Gratis por tiempo limitado';
  }
  return formatPrice(c.priceCents);
}

/**
 * Tarjeta del catálogo: bloque superior del color de la categoría, datos del curso y «Ver curso».
 * El título es el único enlace y se estira sobre toda la tarjeta (una sola parada de teclado, research R-008).
 */
export function CourseCard({ course }: { course: CourseSummary }) {
  const style = categoryStyle(course.category.slug);
  return (
    <li className="group relative flex flex-col overflow-hidden rounded-card border border-line bg-surface shadow-card transition-shadow focus-within:ring-2 focus-within:ring-focus hover:shadow-lg">
      <div
        data-testid="bloque-categoria"
        className={`relative flex h-28 items-end justify-between overflow-hidden px-5 pb-3 ${TONE_CLASS[style.tone]}`}
      >
        <span className="text-sm font-semibold">{course.category.name}</span>
        <CategoryIcon name={style.icon} className="h-14 w-14 opacity-80" />
        <span
          aria-hidden="true"
          className="absolute -right-6 -top-8 h-24 w-24 rounded-full bg-current opacity-10"
        />
      </div>
      <div className="flex flex-1 flex-col p-5">
        <h3 className="font-heading text-lg font-bold leading-snug">
          <Link
            href={`/cursos/${course.slug}`}
            className="text-ink no-underline after:absolute after:inset-0 after:content-[''] hover:text-link focus-visible:outline-none"
          >
            {course.title}
          </Link>
        </h3>
        <p className="mt-2 text-sm">Docente: {course.teacher.name}</p>
        <p data-testid="meta-curso" className="mt-1 text-sm text-muted">
          {formatDuration(course.durationSeconds)} · <StarIcon /> {formatRating(course.rating)}
        </p>
        <div className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-4">
          <p className="text-lg font-bold">{priceLabel(course)}</p>
          <span
            aria-hidden="true"
            className={`${buttonClass} shrink-0 whitespace-nowrap px-4 text-sm`}
          >
            Ver curso
          </span>
        </div>
      </div>
    </li>
  );
}

export function CourseGrid({ courses }: { courses: CourseSummary[] }) {
  return (
    <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
      {courses.map((c) => (
        <CourseCard key={c.id} course={c} />
      ))}
    </ul>
  );
}

export function CourseGridSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div
      role="status"
      aria-label="Cargando cursos"
      className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3"
    >
      {Array.from({ length: count }, (_, i) => (
        <div
          key={i}
          className="overflow-hidden rounded-card border border-line bg-surface shadow-card"
          aria-hidden="true"
        >
          <div className="skeleton h-28 w-full rounded-none" />
          <div className="p-5">
            <div className="skeleton h-6 w-4/5" />
            <div className="skeleton mt-3 h-4 w-2/3" />
            <div className="skeleton mt-6 h-5 w-1/4" />
          </div>
        </div>
      ))}
      <span className="sr-only">Cargando cursos…</span>
    </div>
  );
}
