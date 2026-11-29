import type { Metadata } from 'next';
import { ForgotForm } from '@/components/AuthForms';
import { PageTitle } from '@/components/ui';

export const metadata: Metadata = { title: 'Recuperar contraseña' };

export default function Page() {
  return (
    <div className="mx-auto max-w-md">
      <PageTitle>Recuperar contraseña</PageTitle>
      <p className="mb-6 mt-2">
        Escribe tu correo y te enviaremos un enlace para crear una contraseña nueva.
      </p>
      <ForgotForm />
    </div>
  );
}
