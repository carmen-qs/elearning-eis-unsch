import type { Metadata } from 'next';
import { LoginForm } from '@/components/AuthForms';
import { PageTitle } from '@/components/ui';

export const metadata: Metadata = { title: 'Ingresar' };

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const sp = await searchParams;
  const next = Array.isArray(sp.next) ? sp.next[0] : sp.next;
  return (
    <div className="mx-auto max-w-md">
      <PageTitle>Ingresar</PageTitle>
      <div className="mt-6">
        <LoginForm next={next} />
      </div>
    </div>
  );
}
