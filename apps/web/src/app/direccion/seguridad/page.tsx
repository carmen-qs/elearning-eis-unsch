import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SecurityAdmin } from '@/components/DirectorPages';
import { RequireRole } from '@/components/RequireRole';

export const metadata: Metadata = { title: 'Seguridad', robots: { index: false } };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <RequireRole roles={['director']}>
        <SecurityAdmin />
      </RequireRole>
    </Suspense>
  );
}
