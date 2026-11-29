import type { Metadata } from 'next';
import { RegisterForm } from '@/components/AuthForms';
import { PageTitle } from '@/components/ui';

export const metadata: Metadata = { title: 'Crear cuenta' };

export default function Page() {
  return (
    <div className="mx-auto max-w-md">
      <PageTitle>Crear cuenta</PageTitle>
      <p className="mb-6 mt-2">Regístrate para comprar cursos y seguir tu progreso.</p>
      <RegisterForm />
    </div>
  );
}
