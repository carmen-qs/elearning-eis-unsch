'use client';

import { useCallback, useEffect, useState } from 'react';
import { ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatDateTime, formatPrice } from '@/lib/format';
import { formatDay, type ComplaintSheet } from './ComplaintsBook';
import { DirectorNav } from './DirectorPages';
import { Alert, Badge, PageTitle, secondaryButtonClass } from './ui';

const message = (err: unknown) =>
  err instanceof ApiError ? err.message : 'Ocurrió un error inesperado. Inténtalo de nuevo.';

/** Spec 018 (US3): registro del Libro de Reclamaciones para la Dirección. */
export function DirectorComplaints() {
  const { authedApi } = useAuth();
  const [items, setItems] = useState<ComplaintSheet[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    async (after: string | null) => {
      setBusy(true);
      try {
        const page = await authedApi<{ items: ComplaintSheet[]; nextCursor: string | null }>(
          `/api/purchase/director/complaints?limit=20${after ? `&cursor=${after}` : ''}`,
        );
        setItems((prev) => (after ? [...(prev ?? []), ...page.items] : page.items));
        setCursor(page.nextCursor);
      } catch (e) {
        setError(message(e));
      } finally {
        setBusy(false);
      }
    },
    [authedApi],
  );
  useEffect(() => {
    void load(null);
  }, [load]);

  return (
    <div>
      <DirectorNav current="/direccion/reclamaciones" />
      <PageTitle>Libro de Reclamaciones</PageTitle>
      <p className="mt-2 text-muted">
        Hojas registradas, de la más reciente a la más antigua. Responde a cada consumidor por
        correo antes de la fecha límite.
      </p>
      {error ? <Alert kind="error">{error}</Alert> : null}
      {items === null ? (
        error ? null : (
          <p role="status">Cargando las hojas…</p>
        )
      ) : items.length === 0 ? (
        <p className="mt-6">Aún no hay reclamos ni quejas.</p>
      ) : (
        <ul className="mt-6 space-y-3" aria-label="Hojas de reclamación">
          {items.map((c) => (
            <li key={c.id} className="rounded-card border border-line bg-surface p-4 shadow-card">
              <details>
                <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-3">
                  <strong>N.° {c.number}</strong>
                  <Badge tone={c.kind === 'reclamo' ? 'warn' : 'info'}>
                    {c.kind === 'reclamo' ? 'Reclamo' : 'Queja'}
                  </Badge>
                  <span>{c.consumer.name}</span>
                  <span className="text-sm text-muted">
                    {formatDateTime(c.filedAt)} · Responder hasta el {formatDay(c.responseDueOn)}
                  </span>
                </summary>
                <dl className="mt-3 grid gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]">
                  <dt className="font-semibold">Documento</dt>
                  <dd>
                    {c.consumer.docType} {c.consumer.docNumber}
                  </dd>
                  <dt className="font-semibold">Domicilio</dt>
                  <dd>{c.consumer.address}</dd>
                  <dt className="font-semibold">Contacto</dt>
                  <dd>
                    {c.consumer.phone} ·{' '}
                    <a href={`mailto:${c.consumer.email}`}>{c.consumer.email}</a>
                  </dd>
                  {c.consumer.isMinor ? (
                    <>
                      <dt className="font-semibold">Apoderado</dt>
                      <dd>
                        {c.consumer.guardianName} · {c.consumer.guardianDoc}
                      </dd>
                    </>
                  ) : null}
                  <dt className="font-semibold">
                    {c.good.kind === 'product' ? 'Producto' : 'Servicio'}
                  </dt>
                  <dd>
                    {c.good.description}
                    {c.good.amountCents !== null ? ` · ${formatPrice(c.good.amountCents)}` : ''}
                  </dd>
                  <dt className="font-semibold">Detalle</dt>
                  <dd className="whitespace-pre-line">{c.detail}</dd>
                  <dt className="font-semibold">Pedido</dt>
                  <dd className="whitespace-pre-line">{c.request}</dd>
                </dl>
              </details>
            </li>
          ))}
        </ul>
      )}
      {cursor ? (
        <button
          type="button"
          className={`${secondaryButtonClass} mt-4`}
          disabled={busy}
          onClick={() => void load(cursor)}
        >
          Ver más
        </button>
      ) : null}
    </div>
  );
}
