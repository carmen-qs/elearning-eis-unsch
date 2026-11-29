import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Learn } from '@/components/Learn';
import { RequireAuth } from '@/components/RequireAuth';

export const metadata: Metadata = { title: 'Clase', robots: { index: false } };

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return (
    <Suspense fallback={null}>
      <RequireAuth>
        <Learn slug={slug} />
      </RequireAuth>
    </Suspense>
  );
}
