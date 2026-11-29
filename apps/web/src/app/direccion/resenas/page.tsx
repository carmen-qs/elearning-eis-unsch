import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ReviewsAdmin } from '@/components/DirectorPages';
import { RequireRole } from '@/components/RequireRole';

export const metadata: Metadata = { title: 'Reseñas', robots: { index: false } };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <RequireRole roles={['director']}>
        <ReviewsAdmin />
      </RequireRole>
    </Suspense>
  );
}
