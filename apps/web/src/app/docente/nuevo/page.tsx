import type { Metadata } from 'next';
import { Suspense } from 'react';
import { RequireRole } from '@/components/RequireRole';
import { NewCourse } from '@/components/TeacherPages';

export const metadata: Metadata = { title: 'Crear un curso', robots: { index: false } };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <RequireRole roles={['teacher']}>
        <NewCourse />
      </RequireRole>
    </Suspense>
  );
}
