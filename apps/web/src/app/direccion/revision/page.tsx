import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ReviewInbox } from '@/components/DirectorPages';
import { RequireRole } from '@/components/RequireRole';

export const metadata: Metadata = { title: 'Revisión de cursos', robots: { index: false } };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <RequireRole roles={['director']}>
        <ReviewInbox />
      </RequireRole>
    </Suspense>
  );
}
