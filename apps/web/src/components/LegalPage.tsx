import type { ReactNode } from 'react';
import { LEGAL } from '@/lib/legal';
import { PageTitle } from './ui';

/** Spec 018: estructura común de las páginas legales (texto largo legible, con índice por secciones). */
export function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <article className="legal mx-auto max-w-3xl space-y-6 leading-relaxed [&_h2]:mt-8 [&_h2]:text-2xl [&_h2]:font-bold [&_li]:mt-1 [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-6">
      <header className="space-y-2">
        <PageTitle>{title}</PageTitle>
        <p className="text-sm text-muted">Vigente desde el {LEGAL.vigencia}.</p>
      </header>
      {children}
    </article>
  );
}

/** Datos de quien vende, tal como los exige la normativa de consumo. */
export function ProviderData() {
  return (
    <dl className="grid gap-x-4 gap-y-1 rounded-card border border-line bg-surface p-4 sm:grid-cols-[auto_1fr]">
      <dt className="font-semibold">Razón social</dt>
      <dd>{LEGAL.razonSocial}</dd>
      <dt className="font-semibold">RUC</dt>
      <dd>{LEGAL.ruc}</dd>
      <dt className="font-semibold">Domicilio</dt>
      <dd>{LEGAL.direccion}</dd>
      <dt className="font-semibold">Correo</dt>
      <dd>{LEGAL.correo}</dd>
    </dl>
  );
}
