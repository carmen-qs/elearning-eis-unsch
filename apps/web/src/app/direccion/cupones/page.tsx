import type { Metadata } from 'next';
import { Suspense } from 'react';
import { CouponsAdmin } from '@/components/DirectorPages';
import { RequireRole } from '@/components/RequireRole';

export const metadata: Metadata = { title: 'Cupones', robots: { index: false } };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <RequireRole roles={['director']}>
        <CouponsAdmin />
      </RequireRole>
    </Suspense>
  );
}
