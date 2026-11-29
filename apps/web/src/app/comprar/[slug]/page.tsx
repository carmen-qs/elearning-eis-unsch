import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { Checkout } from '@/components/Checkout';
import { ErrorState } from '@/components/ErrorState';
import { RequireAuth } from '@/components/RequireAuth';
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
  return (
    <Suspense fallback={null}>
      <RequireAuth>
        <Checkout course={course} />
      </RequireAuth>
    </Suspense>
  );
}
