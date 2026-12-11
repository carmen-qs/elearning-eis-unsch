import type { Metadata } from 'next';
import { Suspense } from 'react';
import { DirectorComplaints } from '@/components/DirectorComplaints';
import { RequireRole } from '@/components/RequireRole';

export const metadata: Metadata = { title: 'Libro de Reclamaciones', robots: { index: false } };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <RequireRole roles={['director']}>
        <DirectorComplaints />
      </RequireRole>
    </Suspense>
  );
}
