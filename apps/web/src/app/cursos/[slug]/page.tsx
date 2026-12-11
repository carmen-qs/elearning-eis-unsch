import Link from 'next/link';
import { Suspense } from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { StarIcon } from '@/components/CategoryIcon';
import { priceLabel } from '@/components/CourseCard';
import { ErrorState } from '@/components/ErrorState';
import { buttonClass } from '@/components/ui';
import { ApiError } from '@/lib/api';
import { fetchCourse, fetchReviews } from '@/lib/catalog';
import { TONE_CLASS, categoryPhoto, categoryStyle } from '@/lib/category-style';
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
        <li key={r.id} className="rounded-card border border-line bg-surface p-5 shadow-card">
          <p className="font-semibold">
            {r.authorName}{' '}
            <span className="font-normal text-muted">· {formatDate(r.createdAt)}</span>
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
  // Spec 017 (FR-026): «Próximamente» se muestra, pero no se compra ni se inscribe.
  const comingSoon = c.status === 'coming_soon' || c.available === false;
  const buyable = !comingSoon && (c.modality === 'paid' || window?.state === 'open');
  const style = categoryStyle(c.category.slug);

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
          <header
            data-theme="dark"
            className={`relative isolate overflow-hidden rounded-card px-6 pb-8 pt-24 text-ink sm:px-8 sm:pt-32 ${TONE_CLASS[style.tone]}`}
          >
            {/* foto real de la categoría (enmienda E-004), oscurecida para el texto */}
            <span
              aria-hidden="true"
              className="absolute inset-0 -z-10 bg-cover bg-center"
              style={{ backgroundImage: `url(${categoryPhoto(c.category.slug)})` }}
            />
            <span
              aria-hidden="true"
              className="absolute inset-0 -z-10 bg-gradient-to-t from-bg via-bg/80 to-bg/20"
            />
            <p className="etiqueta text-link">
              {c.category.name}
              {comingSoon ? (
                <span className="ml-3 rounded-btn bg-black/70 px-2.5 py-1 text-gold-soft">
                  Próximamente
                </span>
              ) : null}
            </p>
            <h1 className="mt-3 max-w-2xl text-4xl leading-tight tracking-tight sm:text-5xl">
              {c.title}
            </h1>
          </header>
          <p className="mt-5">
            Docente: <strong>{c.teacher.name}</strong>
          </p>
          <p className="mt-1 text-muted">
            {formatDuration(c.durationSeconds)} · {c.lessonCount}{' '}
            {c.lessonCount === 1 ? 'clase' : 'clases'} · <StarIcon /> {formatRating(c.rating)}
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
                  className="rounded-card border border-line bg-surface px-5 py-3 shadow-card"
                  open={s.position === 1}
                >
                  <summary className="flex min-h-11 cursor-pointer items-center gap-1 font-heading text-lg font-bold">
                    {s.position}. {s.title}{' '}
                    <span className="text-sm font-normal text-muted">
                      ({s.lessons.length} {s.lessons.length === 1 ? 'clase' : 'clases'})
                    </span>
                  </summary>
                  <ol className="mt-2 space-y-1 pl-2">
                    {s.lessons.map((l) => (
                      <li key={l.id} className="flex justify-between gap-4">
                        <span>{l.title}</span>
                        <span className="text-muted">{formatClock(l.durationSeconds)}</span>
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
          className="h-fit rounded-card border border-line bg-surface p-6 shadow-card lg:sticky lg:top-24"
        >
          <p className="font-heading text-3xl font-bold">{priceLabel(c)}</p>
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
              className={`${buttonClass} mt-4 w-full no-underline !text-on-primary`}
            >
              {c.modality === 'paid' ? 'Comprar el curso' : 'Inscribirme gratis'}
            </Link>
          ) : (
            <p className="mt-4 rounded-btn bg-surface-2 p-3 text-sm">
              {comingSoon
                ? 'Próximamente: este curso aún no está a la venta.'
                : 'Por ahora no se puede tomar este curso.'}
            </p>
          )}
        </aside>
      </div>
    </article>
  );
}
