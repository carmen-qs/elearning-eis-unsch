import type { Metadata } from 'next';
import { Suspense } from 'react';
import { MyCourses } from '@/components/MyLists';
import { RequireAuth } from '@/components/RequireAuth';

export const metadata: Metadata = { title: 'Mis cursos', robots: { index: false } };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <RequireAuth>
        <MyCourses />
      </RequireAuth>
    </Suspense>
  );
}
