import type { Metadata } from 'next';
import { Suspense } from 'react';
import { CategoriesAdmin } from '@/components/DirectorPages';
import { RequireRole } from '@/components/RequireRole';

export const metadata: Metadata = { title: 'Categorías', robots: { index: false } };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <RequireRole roles={['director']}>
        <CategoriesAdmin />
      </RequireRole>
    </Suspense>
  );
}
