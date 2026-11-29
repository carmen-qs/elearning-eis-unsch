import type { Metadata } from 'next';
import { ResetForm } from '@/components/AuthForms';
import { PageTitle } from '@/components/ui';

export const metadata: Metadata = { title: 'Nueva contraseña' };

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  const sp = await searchParams;
  const token = Array.isArray(sp.token) ? sp.token[0] : sp.token;
  return (
    <div className="mx-auto max-w-md">
      <PageTitle>Nueva contraseña</PageTitle>
      <div className="mt-6">
        <ResetForm token={token} />
      </div>
    </div>
  );
}
