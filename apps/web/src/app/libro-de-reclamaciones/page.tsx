import type { Metadata } from 'next';
import { ComplaintsBook } from '@/components/ComplaintsBook';
import { PageTitle } from '@/components/ui';

export const metadata: Metadata = {
  title: 'Libro de Reclamaciones',
  description: 'Registra un reclamo o una queja en el Libro de Reclamaciones virtual.',
};

/** Spec 018 (US2): Libro de Reclamaciones virtual (Ley N.° 29571). */
export default function Page() {
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex items-center gap-3">
        <span aria-hidden="true" className="text-4xl">
          📖
        </span>
        <PageTitle>Libro de Reclamaciones</PageTitle>
      </div>
      <p>
        Conforme al Código de Protección y Defensa del Consumidor, este establecimiento cuenta con
        un Libro de Reclamaciones a tu disposición. Al enviar la hoja recibirás su número y una
        copia por correo.
      </p>
      <ComplaintsBook />
    </div>
  );
}
