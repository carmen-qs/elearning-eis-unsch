import type { Metadata } from 'next';
import { Suspense } from 'react';
import { MyCertificates } from '@/components/MyLists';
import { RequireAuth } from '@/components/RequireAuth';

export const metadata: Metadata = { title: 'Mis certificados', robots: { index: false } };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <RequireAuth>
        <MyCertificates />
      </RequireAuth>
    </Suspense>
  );
}
