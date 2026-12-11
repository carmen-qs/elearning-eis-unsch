import type { Metadata } from 'next';
import { Suspense } from 'react';
import { DirectorCourses } from '@/components/DirectorCourses';
import { RequireRole } from '@/components/RequireRole';

export const metadata: Metadata = { title: 'Cursos', robots: { index: false } };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <RequireRole roles={['director']}>
        <DirectorCourses />
      </RequireRole>
    </Suspense>
  );
}
