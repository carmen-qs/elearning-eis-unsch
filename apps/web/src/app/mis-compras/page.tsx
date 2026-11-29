import type { Metadata } from 'next';
import { Suspense } from 'react';
import { MyPurchases } from '@/components/MyLists';
import { RequireAuth } from '@/components/RequireAuth';

export const metadata: Metadata = { title: 'Mis compras', robots: { index: false } };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <RequireAuth>
        <MyPurchases />
      </RequireAuth>
    </Suspense>
  );
}
