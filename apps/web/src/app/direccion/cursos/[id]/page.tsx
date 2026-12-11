import type { Metadata } from 'next';
import { Suspense } from 'react';
import { DirectorCourseAdmin } from '@/components/DirectorCourses';
import { RequireRole } from '@/components/RequireRole';

export const metadata: Metadata = { title: 'Administrar curso', robots: { index: false } };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Suspense fallback={null}>
      <RequireRole roles={['director']}>
        <DirectorCourseAdmin id={id} />
      </RequireRole>
    </Suspense>
  );
}
