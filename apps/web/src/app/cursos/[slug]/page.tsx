import Link from 'next/link';
import { Suspense } from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { priceLabel } from '@/components/CourseCard';
import { ErrorState } from '@/components/ErrorState';
import { buttonClass } from '@/components/ui';
import { ApiError } from '@/lib/api';
import { fetchCourse, fetchReviews } from '@/lib/catalog';
import {
  formatClock,
  formatDate,
  formatDateTime,
  formatDuration,
  formatRating,
} from '@/lib/format';
import type { CourseDetail } from '@/lib/types';

// ISR bajo demanda (DA-003): la primera visita genera la página y se renueva cada 60 s; el build no llama al backend.
export const revalidate = 60;
export const dynamicParams = true;

type Params = Promise<{ slug: string }>;

async function load(
  slug: string,
): Promise<{ course: CourseDetail } | { error: string | undefined }> {
  try {
    return { course: await fetchCourse(slug) };
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) notFound();
    return { error: err instanceof ApiError ? err.message : undefined };
  }
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { slug } = await params;
  try {
    const c = await fetchCourse(slug);
    return { title: c.title, description: c.description.slice(0, 160) };
  } catch (err) {
    // Un curso inexistente se detecta antes de enviar nada: así la respuesta lleva el estado 404 real.
    if (err instanceof ApiError && err.status === 404) notFound();
    return { title: 'Curso' };
  }
}

async function Reviews({ slug }: { slug: string }) {
  const reviews = await fetchReviews(slug).catch(() => null);
  if (!reviews)
    return (
      <p className="mt-2">No pudimos cargar las reseñas ahora. Vuelve a intentarlo más tarde.</p>
    );
  if (reviews.items.length === 0) return <p className="mt-2">Todavía no hay reseñas.</p>;
  return (
    <ul className="mt-3 space-y-3">
      {reviews.items.map((r) => (
        <li key={r.id} className="rounded-lg border border-[var(--line)] bg-white p-4">
          <p className="font-semibold">
            {r.authorName}{' '}
            <span className="font-normal text-[var(--muted)]">· {formatDate(r.createdAt)}</span>
          </p>
          <p aria-label={`Valoración: ${r.rating} de 5`} className="mt-1">
            <span aria-hidden="true">
              {'★'.repeat(r.rating)}
              {'☆'.repeat(5 - r.rating)}
            </span>{' '}
            {r.rating} de 5
          </p>
          {r.comment ? <p className="mt-1 whitespace-pre-line">{r.comment}</p> : null}
        </li>
      ))}
    </ul>
  );
}

const WINDOW_STATE = {
  upcoming: 'La inscripción gratuita aún no abre',
  open: 'Inscripción gratuita abierta',
  closed: 'La ventana gratuita ya cerró',
} as const;

export default async function CoursePage({ params }: { params: Params }) {
  const { slug } = await params;
  const loaded = await load(slug);
  if ('error' in loaded)
    return <ErrorState message={loaded.error} retryHref={`/cursos/${encodeURIComponent(slug)}`} />;
  const c = loaded.course;
  const window = c.accessWindow;
  const buyable = c.modality === 'paid' || window?.state === 'open';

  return (
    <article>
      <nav aria-label="Ruta de navegación" className="text-sm">
        <Link href="/cursos">Cursos</Link> <span aria-hidden="true">/</span>{' '}
        <Link href={`/cursos?category=${encodeURIComponent(c.category.slug)}`}>
          {c.category.name}
        </Link>
      </nav>
      <div className="mt-4 grid gap-8 lg:grid-cols-[1fr_20rem]">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">{c.title}</h1>
          <p className="mt-2">
            Docente: <strong>{c.teacher.name}</strong>
          </p>
          <p className="mt-1 text-[var(--muted)]">
            {formatDuration(c.durationSeconds)} · {c.lessonCount}{' '}
            {c.lessonCount === 1 ? 'clase' : 'clases'} · {formatRating(c.rating)}
          </p>
          <h2 className="mt-8 text-2xl font-bold">Descripción</h2>
          <p className="mt-2 whitespace-pre-line">{c.description}</p>

          <h2 className="mt-8 text-2xl font-bold">Temario</h2>
          {c.sections.length === 0 ? (
            <p className="mt-2">El temario se publicará pronto.</p>
          ) : (
            <div className="mt-3 space-y-2">
              {c.sections.map((s) => (
                <details
                  key={s.id}
                  className="rounded-lg border border-[var(--line)] bg-white p-3"
                  open={s.position === 1}
                >
                  <summary className="cursor-pointer text-lg font-semibold">
                    {s.position}. {s.title}{' '}
                    <span className="text-sm font-normal text-[var(--muted)]">
                      ({s.lessons.length} {s.lessons.length === 1 ? 'clase' : 'clases'})
                    </span>
                  </summary>
                  <ol className="mt-2 space-y-1 pl-2">
                    {s.lessons.map((l) => (
                      <li key={l.id} className="flex justify-between gap-4">
                        <span>{l.title}</span>
                        <span className="text-[var(--muted)]">
                          {formatClock(l.durationSeconds)}
                        </span>
                      </li>
                    ))}
                  </ol>
                </details>
              ))}
            </div>
          )}

          <h2 className="mt-8 text-2xl font-bold">Reseñas</h2>
          <Suspense
            fallback={
              <div role="status" aria-label="Cargando reseñas" className="mt-3 space-y-3">
                <div className="skeleton h-20 w-full" aria-hidden="true" />
                <span className="sr-only">Cargando reseñas…</span>
              </div>
            }
          >
            <Reviews slug={slug} />
          </Suspense>
        </div>

        <aside
          aria-label="Inscripción"
          className="h-fit rounded-lg border border-[var(--line)] bg-white p-5"
        >
          <p className="text-2xl font-bold">{priceLabel(c)}</p>
          {window ? (
            <div className="mt-3 text-sm">
              <p className="font-semibold">{WINDOW_STATE[window.state]}</p>
              <p>
                Del {formatDateTime(window.start)} al {formatDateTime(window.end)}
              </p>
              <p>Avance mínimo para certificar: {window.minProgressPct} %</p>
            </div>
          ) : null}
          {buyable ? (
            <Link
              href={`/comprar/${encodeURIComponent(c.slug)}`}
              className={`${buttonClass} mt-4 w-full no-underline !text-white`}
            >
              {c.modality === 'paid' ? 'Comprar el curso' : 'Inscribirme gratis'}
            </Link>
          ) : (
            <p className="mt-4 rounded-md bg-slate-100 p-3 text-sm">
              Por ahora no se puede tomar este curso.
            </p>
          )}
        </aside>
      </div>
    </article>
  );
}
