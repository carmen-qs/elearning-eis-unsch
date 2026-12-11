import Link from 'next/link';
import { TONE_CLASS, categoryPhoto, categoryStyle } from '@/lib/category-style';
import { formatDate, formatDuration, formatPrice, formatRating } from '@/lib/format';
import type { CourseSummary } from '@/lib/types';
import { StarIcon } from './CategoryIcon';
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
 * Tarjeta del catálogo: foto real de la categoría (enmienda E-004), datos del curso y «Ver curso».
 * El título es el único enlace y se estira sobre toda la tarjeta (una sola parada de teclado, research R-008).
 */
export function CourseCard({ course }: { course: CourseSummary }) {
  const style = categoryStyle(course.category.slug);
  return (
    <li className="group relative flex flex-col overflow-hidden rounded-card border border-line bg-surface shadow-card transition-shadow focus-within:ring-2 focus-within:ring-focus hover:shadow-glow hover:border-primary/40">
      <div
        data-testid="bloque-categoria"
        className={`relative flex h-40 items-end overflow-hidden px-5 pb-4 ${TONE_CLASS[style.tone]}`}
      >
        {/* foto real de la categoría; si aún no existe queda el fondo del tono */}
        <span
          aria-hidden="true"
          className="absolute inset-0 bg-cover bg-center transition-transform duration-700 group-hover:scale-105"
          style={{ backgroundImage: `url(${categoryPhoto(course.category.slug)})` }}
        />
        <span
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-t from-scrim-strong via-scrim-soft to-transparent"
        />
        <span className="etiqueta relative rounded-btn bg-black/70 px-2.5 py-1 text-gold-soft backdrop-blur-sm">
          {course.category.name}
        </span>
        {course.status === 'coming_soon' ? (
          <span className="etiqueta relative ml-2 rounded-btn bg-black/70 px-2.5 py-1 text-gold-soft backdrop-blur-sm">
            Próximamente
          </span>
        ) : null}
      </div>
      <div className="flex flex-1 flex-col p-5">
        <h3 className="font-heading text-2xl font-semibold leading-tight">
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
          <p className="text-lg font-bold">
            {course.status === 'coming_soon' ? 'Próximamente' : priceLabel(course)}
          </p>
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
          <div className="skeleton h-40 w-full rounded-none" />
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
