'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatDate, formatDateTime, formatPrice } from '@/lib/format';
import type { CertificateItem, CourseProgress, EnrollmentItem, PurchasePage } from '@/lib/purchase';
import type { CourseSummary } from '@/lib/types';
import { Alert, buttonClass, PageTitle, secondaryButtonClass } from './ui';

function useLoad<T>(load: () => Promise<T>) {
  const [state, setState] = useState<
    { status: 'loading' } | { status: 'ok'; data: T } | { status: 'error'; message: string }
  >({ status: 'loading' });
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    setState({ status: 'loading' });
    load().then(
      (data) => alive && setState({ status: 'ok', data }),
      (err: unknown) =>
        alive &&
        setState({
          status: 'error',
          message: err instanceof ApiError ? err.message : 'No pudimos cargar la información.',
        }),
    );
    return () => {
      alive = false;
    };
    // `load` cambia de identidad en cada render; solo se recarga con `reload`.
  }, [n]);
  return { state, reload: () => setN((x) => x + 1) };
}

function Loading({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label}>
      <div className="skeleton h-24 w-full" aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </div>
  );
}
function Failure({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <Alert kind="error">
      <p>{message}</p>
      <button type="button" className="mt-2 font-semibold underline" onClick={onRetry}>
        Reintentar
      </button>
    </Alert>
  );
}

interface CourseRow {
  enrollment: EnrollmentItem;
  course: CourseSummary | null;
  progress: CourseProgress | null;
}

export function MyCourses() {
  const { authedApi } = useAuth();
  const { state, reload } = useLoad<CourseRow[]>(async () => {
    const { items } = await authedApi<{ items: EnrollmentItem[] }>('/api/purchase/enrollments/me');
    return Promise.all(
      items.map(async (enrollment) => {
        const [course, progress] = await Promise.all([
          api<CourseSummary>(
            `/api/catalog/courses/${encodeURIComponent(enrollment.courseSlug)}`,
          ).catch(() => null),
          authedApi<CourseProgress>(`/api/progress/progress/courses/${enrollment.courseId}`).catch(
            () => null,
          ),
        ]);
        return { enrollment, course, progress };
      }),
    );
  });
  return (
    <div>
      <PageTitle>Mis cursos</PageTitle>
      <div className="mt-6">
        {state.status === 'loading' ? (
          <Loading label="Cargando tus cursos" />
        ) : state.status === 'error' ? (
          <Failure message={state.message} onRetry={reload} />
        ) : state.data.length === 0 ? (
          <div className="rounded-lg border border-[var(--line)] bg-white p-6">
            <p className="font-semibold">Todavía no tienes cursos.</p>
            <Link href="/cursos" className={`${buttonClass} mt-3 no-underline !text-white`}>
              Explorar los cursos
            </Link>
          </div>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {state.data.map(({ enrollment: e, course, progress }) => {
              const pct = progress?.progressPct ?? 0;
              return (
                <li
                  key={e.id}
                  className="flex flex-col rounded-lg border border-[var(--line)] bg-white p-4"
                >
                  <h2 className="text-lg font-bold leading-snug">
                    {course?.title ?? e.courseSlug}
                  </h2>
                  <p className="mt-1 text-sm text-[var(--muted)]">
                    {e.type === 'PAID'
                      ? 'Acceso permanente'
                      : e.expiresAt
                        ? e.hasAccess
                          ? `Gratuito: cierra el ${formatDate(e.expiresAt)}`
                          : `Acceso vencido el ${formatDate(e.expiresAt)}`
                        : 'Gratuito'}
                  </p>
                  <div className="mt-3">
                    <div
                      role="progressbar"
                      aria-label={`Avance de ${course?.title ?? e.courseSlug}`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={pct}
                      className="h-3 w-full rounded bg-slate-200"
                    >
                      <div className="h-3 rounded bg-[var(--brand)]" style={{ width: `${pct}%` }} />
                    </div>
                    <p className="mt-1 text-sm">
                      {pct} % completado{progress?.courseCompleted ? ' · ¡Curso terminado!' : ''}
                    </p>
                  </div>
                  <div className="mt-auto pt-3">
                    {e.hasAccess ? (
                      <Link
                        href={`/aprender/${encodeURIComponent(e.courseSlug)}`}
                        className={`${buttonClass} no-underline !text-white`}
                      >
                        {pct > 0 ? 'Continuar' : 'Empezar'}
                      </Link>
                    ) : (
                      <p className="rounded-md bg-slate-100 p-2 text-sm">
                        Tu acceso a este curso venció.
                      </p>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

const STATUS_LABEL = {
  PAID: 'Pagado',
  PENDING: 'En proceso',
  REJECTED: 'Rechazado',
  EXPIRED: 'Vencido',
} as const;

export function MyPurchases() {
  const { authedApi } = useAuth();
  const [page, setPage] = useState(1);
  const { state, reload } = useLoad(() =>
    authedApi<PurchasePage>(`/api/purchase/purchases/me?page=${page}&pageSize=10`),
  );
  useEffect(() => reload(), [page]);
  return (
    <div>
      <PageTitle>Mis compras</PageTitle>
      <div className="mt-6">
        {state.status === 'loading' ? (
          <Loading label="Cargando tus compras" />
        ) : state.status === 'error' ? (
          <Failure message={state.message} onRetry={reload} />
        ) : state.data.items.length === 0 ? (
          <p className="rounded-lg border border-[var(--line)] bg-white p-6">
            Aún no tienes compras.
          </p>
        ) : (
          <>
            <div className="overflow-x-auto rounded-lg border border-[var(--line)] bg-white">
              <table className="w-full text-left">
                <caption className="sr-only">
                  Historial de compras, de la más reciente a la más antigua
                </caption>
                <thead className="bg-slate-100">
                  <tr>
                    <th scope="col" className="p-3">
                      Fecha
                    </th>
                    <th scope="col" className="p-3">
                      Curso
                    </th>
                    <th scope="col" className="p-3">
                      Monto
                    </th>
                    <th scope="col" className="p-3">
                      Cupón
                    </th>
                    <th scope="col" className="p-3">
                      Estado
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {state.data.items.map((p) => (
                    <tr key={p.id} className="border-t border-[var(--line)]">
                      <td className="p-3">{formatDateTime(p.createdAt)}</td>
                      <td className="p-3">
                        <Link href={`/cursos/${encodeURIComponent(p.courseSlug)}`}>
                          {p.courseSlug}
                        </Link>
                      </td>
                      <td className="p-3">{formatPrice(p.amountCents)}</td>
                      <td className="p-3">{p.couponCode ?? '—'}</td>
                      <td className="p-3">
                        {STATUS_LABEL[p.status]}
                        {p.status === 'REJECTED' && p.rejectReason ? (
                          <span className="block text-sm text-[var(--muted)]">
                            {p.rejectReason}
                          </span>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <nav aria-label="Paginación" className="mt-4 flex items-center justify-between">
              <button
                type="button"
                className={secondaryButtonClass}
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
              >
                ← Anterior
              </button>
              <p aria-live="polite">
                Página {state.data.page} de{' '}
                {Math.max(1, Math.ceil(state.data.total / state.data.pageSize))}
              </p>
              <button
                type="button"
                className={secondaryButtonClass}
                disabled={state.data.page * state.data.pageSize >= state.data.total}
                onClick={() => setPage((p) => p + 1)}
              >
                Siguiente →
              </button>
            </nav>
          </>
        )}
      </div>
    </div>
  );
}

export function MyCertificates() {
  const { authedApi, authedRaw } = useAuth();
  const { state, reload } = useLoad(() =>
    authedApi<{ items: CertificateItem[] }>('/api/certificate/certificates/me').then(
      (r) => r.items,
    ),
  );
  const [error, setError] = useState('');

  const download = useCallback(
    async (code: string) => {
      setError('');
      try {
        const res = await authedRaw(`/api/certificate/certificates/${code}/pdf`);
        const url = URL.createObjectURL(await res.blob());
        const a = document.createElement('a');
        a.href = url;
        a.download = `certificado-${code}.pdf`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'No pudimos descargar el certificado.');
      }
    },
    [authedRaw],
  );

  return (
    <div>
      <PageTitle>Mis certificados</PageTitle>
      <div className="mt-6 space-y-4">
        {error ? <Alert kind="error">{error}</Alert> : null}
        {state.status === 'loading' ? (
          <Loading label="Cargando tus certificados" />
        ) : state.status === 'error' ? (
          <Failure message={state.message} onRetry={reload} />
        ) : state.data.length === 0 ? (
          <p className="rounded-lg border border-[var(--line)] bg-white p-6">
            Aún no tienes certificados. Se emiten automáticamente al terminar un curso.
          </p>
        ) : (
          <ul className="space-y-3">
            {state.data.map((c) => (
              <li
                key={c.code}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--line)] bg-white p-4"
              >
                <div>
                  <h2 className="text-lg font-bold">{c.courseTitle}</h2>
                  <p className="text-sm">
                    Docente: {c.teacherName} · Emitido el {formatDate(c.issuedAt)}
                  </p>
                  <p className="text-sm">
                    Código: <span className="font-mono">{c.code}</span> ·{' '}
                    <Link href={`/verificar/${c.code}`}>Página de verificación</Link>
                  </p>
                </div>
                <button
                  type="button"
                  className={buttonClass}
                  onClick={() => download(c.code)}
                  aria-label={`Descargar PDF del certificado de ${c.courseTitle}`}
                >
                  Descargar PDF
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
