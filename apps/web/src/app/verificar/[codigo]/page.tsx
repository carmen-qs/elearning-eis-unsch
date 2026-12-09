import Link from 'next/link';
import type { Metadata } from 'next';
import { Alert } from '@/components/ui';
import { ApiError, api } from '@/lib/api';
import { normalizeCertificateCode, safeDecode } from '@/lib/certificate-code';
import { formatDate } from '@/lib/format';
import type { CertificateVerification } from '@/lib/types';

export const metadata: Metadata = {
  title: 'Verificación de certificado',
  robots: { index: false },
};
// La verificación puede cambiar (un certificado alterado deja de ser válido): se cachea poco (60 s).
export const revalidate = 60;

type Result =
  | { kind: 'ok'; cert: CertificateVerification }
  | { kind: 'invalid' }
  | { kind: 'error'; message: string | undefined };

async function verify(raw: string): Promise<Result> {
  const code = normalizeCertificateCode(safeDecode(raw));
  if (!code) return { kind: 'invalid' };
  try {
    const cert = await api<CertificateVerification>(
      `/api/certificate/certificates/verify/${code}`,
      { next: { revalidate: 60 } },
    );
    return cert.valid ? { kind: 'ok', cert } : { kind: 'invalid' };
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return { kind: 'invalid' };
    return { kind: 'error', message: err instanceof ApiError ? err.message : undefined };
  }
}

export default async function Page({ params }: { params: Promise<{ codigo: string }> }) {
  const { codigo } = await params;
  const r = await verify(codigo);
  return (
    <div className="max-w-2xl">
      <h1 className="text-3xl font-bold tracking-tight">Verificación de certificado</h1>
      <div className="mt-6" aria-live="polite">
        {r.kind === 'ok' ? (
          <section aria-labelledby="ok" className="space-y-4">
            <Alert kind="ok">
              <h2 id="ok" className="text-xl font-bold">
                Certificado auténtico
              </h2>
            </Alert>
            <dl className="grid gap-3 rounded-card border border-line bg-surface shadow-card p-5 sm:grid-cols-[10rem_1fr]">
              <dt className="font-semibold">Estudiante</dt>
              <dd>{r.cert.studentName}</dd>
              <dt className="font-semibold">Curso</dt>
              <dd>{r.cert.courseTitle}</dd>
              <dt className="font-semibold">Docente</dt>
              <dd>{r.cert.teacherName}</dd>
              <dt className="font-semibold">Finalizó el</dt>
              <dd>{formatDate(r.cert.completedAt)}</dd>
              <dt className="font-semibold">Emitido el</dt>
              <dd>{formatDate(r.cert.issuedAt)}</dd>
              <dt className="font-semibold">Código</dt>
              <dd className="font-mono">{r.cert.code}</dd>
            </dl>
          </section>
        ) : r.kind === 'invalid' ? (
          <Alert kind="error">
            <h2 className="text-xl font-bold">No se pudo verificar este certificado</h2>
            <p className="mt-1">
              El código no existe o los datos no coinciden. Revisa que esté bien escrito.
            </p>
          </Alert>
        ) : (
          <Alert kind="error">
            <h2 className="text-xl font-bold">No pudimos consultar el certificado ahora</h2>
            <p className="mt-1">{r.message ?? 'Inténtalo de nuevo en unos minutos.'}</p>
          </Alert>
        )}
      </div>
      <p className="mt-6">
        <Link href="/verificar">Verificar otro certificado</Link>
      </p>
    </div>
  );
}
