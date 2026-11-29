import type { Metadata } from 'next';
import { VerifyCodeForm } from '@/components/VerifyCodeForm';
import { PageTitle } from '@/components/ui';

export const metadata: Metadata = { title: 'Verificar un certificado' };

export default function Page() {
  return (
    <div>
      <PageTitle>Verificar un certificado</PageTitle>
      <p className="mb-6 mt-2 max-w-2xl">
        Escribe el código del certificado (o escanea su código QR) para comprobar que es auténtico.
      </p>
      <VerifyCodeForm />
    </div>
  );
}
