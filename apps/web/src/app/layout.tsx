import type { Metadata, Viewport } from 'next';
import Link from 'next/link';
import { AuthProvider } from '@/lib/auth-context';
import { Header } from '@/components/Header';
import { SessionNotice } from '@/components/SessionNotice';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'Cursos EIS-UNSCH', template: '%s · Cursos EIS-UNSCH' },
  description: 'Cursos en línea de la Escuela de Ingeniería de Sistemas de la UNSCH',
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es">
      <body className="min-h-screen">
        <a
          href="#contenido"
          className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:p-3 focus:font-bold"
        >
          Saltar al contenido
        </a>
        <AuthProvider>
          <Header />
          <SessionNotice />
          <main id="contenido" tabIndex={-1} className="mx-auto max-w-6xl px-4 py-8">
            {children}
          </main>
        </AuthProvider>
        <footer className="mt-12 border-t border-[var(--line)] bg-white">
          <div className="mx-auto max-w-6xl px-4 py-6 text-sm text-[var(--muted)]">
            <p>
              Escuela de Ingeniería de Sistemas · Universidad Nacional de San Cristóbal de Huamanga
            </p>
            <p className="mt-1">
              <Link href="/verificar">Verificar un certificado</Link>
            </p>
          </div>
        </footer>
      </body>
    </html>
  );
}
