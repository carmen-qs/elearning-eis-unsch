import type { Metadata } from 'next';
import { VerifyEmail } from '@/components/AuthForms';
import { PageTitle } from '@/components/ui';

export const metadata: Metadata = { title: 'Verificar correo' };

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  const sp = await searchParams;
  const token = Array.isArray(sp.token) ? sp.token[0] : sp.token;
  return (
    <div className="mx-auto max-w-md">
      <PageTitle>Verificar correo</PageTitle>
      <div className="mt-6">
        <VerifyEmail token={token} />
      </div>
    </div>
  );
}
