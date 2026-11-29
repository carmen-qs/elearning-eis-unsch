import Link from 'next/link';
import { formatDate, formatDuration, formatPrice, formatRating } from '@/lib/format';
import type { CourseSummary } from '@/lib/types';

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

export function CourseCard({ course }: { course: CourseSummary }) {
  return (
    <li className="flex flex-col rounded-lg border border-[var(--line)] bg-white p-4">
      <p className="text-sm font-medium text-[var(--muted)]">{course.category.name}</p>
      <h3 className="mt-1 text-lg font-bold leading-snug">
        <Link href={`/cursos/${course.slug}`}>{course.title}</Link>
      </h3>
      <p className="mt-1 text-sm">Docente: {course.teacher.name}</p>
      <p className="mt-1 text-sm text-[var(--muted)]">
        {formatDuration(course.durationSeconds)} · {formatRating(course.rating)}
      </p>
      <p className="mt-auto pt-3 text-base font-bold">{priceLabel(course)}</p>
    </li>
  );
}

export function CourseGrid({ courses }: { courses: CourseSummary[] }) {
  return (
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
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
      className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
    >
      {Array.from({ length: count }, (_, i) => (
        <div
          key={i}
          className="rounded-lg border border-[var(--line)] bg-white p-4"
          aria-hidden="true"
        >
          <div className="skeleton h-4 w-1/3" />
          <div className="skeleton mt-3 h-6 w-4/5" />
          <div className="skeleton mt-3 h-4 w-2/3" />
          <div className="skeleton mt-6 h-5 w-1/4" />
        </div>
      ))}
      <span className="sr-only">Cargando cursos…</span>
    </div>
  );
}
