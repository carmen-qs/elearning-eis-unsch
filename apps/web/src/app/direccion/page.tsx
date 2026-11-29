import type { Metadata } from 'next';
import { Suspense } from 'react';
import { DirectorMetrics } from '@/components/DirectorPages';
import { RequireRole } from '@/components/RequireRole';

export const metadata: Metadata = { title: 'Panel de la Dirección', robots: { index: false } };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <RequireRole roles={['director']}>
        <DirectorMetrics />
      </RequireRole>
    </Suspense>
  );
}
