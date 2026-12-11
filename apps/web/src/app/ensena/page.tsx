import type { Metadata } from 'next';
import { Suspense } from 'react';
import { TeachApply } from '@/components/TeachApply';
import { PageTitle } from '@/components/ui';

export const metadata: Metadata = {
  title: 'Enseña en EIS-UNSCH',
  description:
    'Postula para publicar cursos en la plataforma de la Escuela de Ingeniería de Sistemas.',
};

/** Spec 017 (US1, FR-001): explicación del programa y postulación. */
export default function Page() {
  return (
    <div className="space-y-8">
      <div className="max-w-3xl space-y-4">
        <PageTitle>Enseña en EIS-UNSCH</PageTitle>
        <p className="text-lg">
          Comparte lo que sabes con estudiantes de Ingeniería de Sistemas. Publica cursos en video
          con subtítulos y un asistente que responde dudas sobre tus clases.
        </p>
        <ol className="list-decimal space-y-1 pl-6">
          <li>Envía tu solicitud con tu experiencia y el curso que propones.</li>
          <li>La Dirección de Escuela la revisa y te responde por correo.</li>
          <li>
            Si la aprueba, tu cuenta pasa a ser docente: preparas el curso y la Dirección lo revisa
            antes de publicarlo.
          </li>
        </ol>
        <p className="text-sm text-muted">
          Si tu solicitud no es aprobada, podrás volver a postular después de 30 días.
        </p>
      </div>
      <section aria-labelledby="postular" className="space-y-4">
        <h2 id="postular" className="text-2xl font-bold">
          Postular
        </h2>
        <Suspense fallback={null}>
          <TeachApply />
        </Suspense>
      </section>
    </div>
  );
}
