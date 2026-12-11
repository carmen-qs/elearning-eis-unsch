import type { Metadata } from 'next';
import { Suspense } from 'react';
import { DirectorTeachers } from '@/components/DirectorTeachers';
import { RequireRole } from '@/components/RequireRole';

export const metadata: Metadata = { title: 'Docentes', robots: { index: false } };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <RequireRole roles={['director']}>
        <DirectorTeachers />
      </RequireRole>
    </Suspense>
  );
}
