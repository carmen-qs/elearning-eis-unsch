import type { Metadata } from 'next';
import { Suspense } from 'react';
import { RequireRole } from '@/components/RequireRole';
import { CourseEditor } from '@/components/TeacherPages';

export const metadata: Metadata = { title: 'Editar curso', robots: { index: false } };

export default async function Page({ params }: { params: Promise<{ courseId: string }> }) {
  const { courseId } = await params;
  return (
    <Suspense fallback={null}>
      <RequireRole roles={['teacher']}>
        <CourseEditor courseId={courseId} />
      </RequireRole>
    </Suspense>
  );
}
