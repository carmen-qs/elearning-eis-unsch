import type { Metadata } from 'next';
import { Suspense } from 'react';
import { RequireRole } from '@/components/RequireRole';
import { TeacherHome } from '@/components/TeacherPages';

export const metadata: Metadata = { title: 'Docente', robots: { index: false } };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <RequireRole roles={['teacher', 'director']}>
        <TeacherHome />
      </RequireRole>
    </Suspense>
  );
}
