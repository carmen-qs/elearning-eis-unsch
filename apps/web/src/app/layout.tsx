import type { Metadata, Viewport } from 'next';
import Link from 'next/link';
import { LEGAL } from '@/lib/legal';
import { Cormorant_Garamond, Inter } from 'next/font/google';
import { AuthProvider } from '@/lib/auth-context';
import { themeInitScript } from '@/lib/theme';
import { Header } from '@/components/Header';
import { SessionNotice } from '@/components/SessionNotice';
import './globals.css';

// Fuentes autoalojadas: Next las descarga al compilar y las sirve desde el propio dominio (research R-003).
const cormorant = Cormorant_Garamond({
  subsets: ['latin'],
  weight: ['500', '600', '700'],
  display: 'swap',
  variable: '--font-cormorant',
});
const inter = Inter({ subsets: ['latin'], display: 'swap', variable: '--font-inter' });

export const metadata: Metadata = {
  title: { default: 'Cursos EIS-UNSCH', template: '%s · Cursos EIS-UNSCH' },
  description: 'Cursos en línea de la Escuela de Ingeniería de Sistemas de la UNSCH',
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es" suppressHydrationWarning className={`${cormorant.variable} ${inter.variable}`}>
      <head>
        {/* Tema antes del primer pintado: sin destello del modo contrario (research R-002). */}
        <script dangerouslySetInnerHTML={{ __html: themeInitScript() }} />
      </head>
      <body className="flex min-h-screen flex-col">
        <a
          href="#contenido"
          className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-btn focus:bg-surface focus:p-3 focus:font-bold"
        >
          Saltar al contenido
        </a>
        <AuthProvider>
          <Header />
          <SessionNotice />
          <main id="contenido" tabIndex={-1} className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">
            {children}
          </main>
        </AuthProvider>
        <footer className="mt-12 border-t border-line bg-surface">
          <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-6 text-sm text-muted">
            <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
              <p>
                Escuela de Ingeniería de Sistemas · Universidad Nacional de San Cristóbal de
                Huamanga
              </p>
              <p className="flex flex-wrap gap-4">
                <Link href="/ensena">Enseña en EIS-UNSCH</Link>
                <Link href="/verificar">Verificar un certificado</Link>
              </p>
            </div>
            {/* Spec 018 (US4): datos de quien vende y páginas legales en todas las páginas */}
            <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
              <p>
                {LEGAL.razonSocial} · RUC {LEGAL.ruc} · {LEGAL.direccion}
              </p>
              <nav aria-label="Información legal" className="flex flex-wrap gap-4">
                <Link href="/terminos">Términos y condiciones</Link>
                <Link href="/privacidad">Política de privacidad</Link>
                <Link href="/libro-de-reclamaciones" className="inline-flex items-center gap-1">
                  <span aria-hidden="true">📖</span> Libro de Reclamaciones
                </Link>
              </nav>
            </div>
          </div>
        </footer>
      </body>
    </html>
  );
}
