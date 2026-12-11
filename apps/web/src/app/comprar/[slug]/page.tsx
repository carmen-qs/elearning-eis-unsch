import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { Suspense } from 'react';
import { Checkout } from '@/components/Checkout';
import { ErrorState } from '@/components/ErrorState';
import { RequireAuth } from '@/components/RequireAuth';
import { Alert, PageTitle } from '@/components/ui';
import { ApiError } from '@/lib/api';
import { fetchCourse } from '@/lib/catalog';

export const metadata: Metadata = { title: 'Comprar', robots: { index: false } };

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  let course;
  try {
    course = await fetchCourse(slug);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) notFound();
    return (
      <ErrorState
        message={err instanceof ApiError ? err.message : undefined}
        retryHref={`/comprar/${encodeURIComponent(slug)}`}
      />
    );
  }
  // Spec 017 (FR-026): un curso «Próximamente» aún no se vende.
  if (course.status === 'coming_soon' || course.available === false) {
    return (
      <div className="space-y-4">
        <PageTitle>{course.title}</PageTitle>
        <Alert kind="info">Este curso aún no está disponible. Vuelve pronto.</Alert>
        <p>
          <Link href={`/cursos/${encodeURIComponent(course.slug)}`}>Volver al curso</Link>
        </p>
      </div>
    );
  }
  return (
    <Suspense fallback={null}>
      <RequireAuth>
        <Checkout course={course} />
      </RequireAuth>
    </Suspense>
  );
}
