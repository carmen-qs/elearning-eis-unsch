'use client';

import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { api, ApiError } from '@/lib/api';
import { formatDateTime, formatPrice } from '@/lib/format';
import { LEGAL, PLAZO_RESPUESTA_DIAS_HABILES } from '@/lib/legal';
import { ProviderData } from './LegalPage';
import { Alert, Button, Field, secondaryButtonClass, selectClass, textAreaClass } from './ui';

export interface ComplaintSheet {
  id: string;
  number: string;
  kind: 'reclamo' | 'queja';
  consumer: {
    name: string;
    docType: string;
    docNumber: string;
    address: string;
    phone: string;
    email: string;
    isMinor: boolean;
    guardianName: string | null;
    guardianDoc: string | null;
  };
  good: { kind: 'product' | 'service'; amountCents: number | null; description: string };
  detail: string;
  request: string;
  filedAt: string;
  responseDueOn: string;
}

const KIND_LABEL = { reclamo: 'Reclamo', queja: 'Queja' } as const;
export const formatDay = (ymd: string) =>
  new Intl.DateTimeFormat('es-PE', { dateStyle: 'long', timeZone: 'America/Lima' }).format(
    new Date(`${ymd}T12:00:00-05:00`),
  );

/** Monto en soles escrito por la persona («49», «49.90», «49,90») → céntimos; `undefined` si no es válido. */
function toCents(v: string): number | null | undefined {
  const t = v.trim().replace(',', '.');
  if (!t) return null;
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(t)) return undefined;
  return Math.round(Number(t) * 100);
}

function Area({
  id,
  label,
  hint,
  error,
  ...p
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string | undefined;
} & React.ComponentPropsWithoutRef<'textarea'>) {
  const describedBy =
    [hint ? `${id}-hint` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ') || undefined;
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block font-medium">
        {label}
      </label>
      {hint ? (
        <p id={`${id}-hint`} className="text-sm text-muted">
          {hint}
        </p>
      ) : null}
      <textarea
        id={id}
        {...p}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className={`${textAreaClass} min-h-28 w-full ${error ? 'border-danger-ink' : ''}`}
      />
      {error ? (
        <p id={`${id}-error`} className="text-sm font-semibold text-danger-ink">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function Fieldset({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-4 rounded-card border border-line bg-surface p-4">
      <legend className="px-1 text-lg font-bold">{legend}</legend>
      {children}
    </fieldset>
  );
}

/** Spec 018 (US2): Libro de Reclamaciones virtual. No exige cuenta. */
export function ComplaintsBook() {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [minor, setMinor] = useState(false);
  const [sheet, setSheet] = useState<ComplaintSheet | null>(null);
  const sheetRef = useRef<HTMLElement>(null);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const s = (k: string) => String(f.get(k) ?? '');
    const amount = toCents(s('amount'));
    setError('');
    if (amount === undefined) {
      setErrors({ 'good.amountCents': 'Escribe el monto en soles, por ejemplo 49.90' });
      return;
    }
    setBusy(true);
    try {
      const out = await api<ComplaintSheet>('/api/purchase/complaints', {
        method: 'POST',
        json: {
          consumer: {
            name: s('name'),
            docType: s('docType'),
            docNumber: s('docNumber'),
            address: s('address'),
            phone: s('phone'),
            email: s('email'),
            isMinor: minor,
            ...(minor ? { guardianName: s('guardianName'), guardianDoc: s('guardianDoc') } : {}),
          },
          good: { kind: s('goodKind'), amountCents: amount, description: s('description') },
          kind: s('kind'),
          detail: s('detail'),
          request: s('request'),
          accepted: f.get('accepted') === 'on',
        },
      });
      setErrors({});
      setSheet(out);
      requestAnimationFrame(() => sheetRef.current?.focus());
    } catch (err) {
      if (err instanceof ApiError && Array.isArray(err.details)) {
        const map: Record<string, string> = {};
        for (const d of err.details as Array<{ campo?: string; motivo?: string }>)
          if (d.campo && d.motivo) map[d.campo] = d.motivo;
        setErrors(map);
        setError('Revisa los campos marcados.');
      } else {
        setError(
          err instanceof ApiError
            ? err.message
            : 'No se pudo enviar. Revisa tu conexión e inténtalo de nuevo.',
        );
      }
    } finally {
      setBusy(false);
    }
  };

  if (sheet) {
    return (
      <section
        ref={sheetRef}
        tabIndex={-1}
        aria-labelledby="hoja-titulo"
        className="space-y-4 rounded-card border border-line bg-surface p-6 focus:outline-none"
      >
        <Alert kind="ok">
          Registramos tu {sheet.kind}. Enviamos una copia a <strong>{sheet.consumer.email}</strong>.
        </Alert>
        <h2 id="hoja-titulo" className="text-2xl font-bold">
          Hoja de reclamación N.° {sheet.number}
        </h2>
        <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]">
          <dt className="font-semibold">Fecha</dt>
          <dd>{formatDateTime(sheet.filedAt)}</dd>
          <dt className="font-semibold">Proveedor</dt>
          <dd>
            {LEGAL.razonSocial} · RUC {LEGAL.ruc}
          </dd>
          <dt className="font-semibold">Tipo</dt>
          <dd>{KIND_LABEL[sheet.kind]}</dd>
          <dt className="font-semibold">Consumidor</dt>
          <dd>
            {sheet.consumer.name} · {sheet.consumer.docType} {sheet.consumer.docNumber}
          </dd>
          <dt className="font-semibold">Domicilio</dt>
          <dd>{sheet.consumer.address}</dd>
          <dt className="font-semibold">Contacto</dt>
          <dd>
            {sheet.consumer.phone} · {sheet.consumer.email}
          </dd>
          {sheet.consumer.isMinor ? (
            <>
              <dt className="font-semibold">Madre, padre o apoderado</dt>
              <dd>
                {sheet.consumer.guardianName} · {sheet.consumer.guardianDoc}
              </dd>
            </>
          ) : null}
          <dt className="font-semibold">
            {sheet.good.kind === 'product' ? 'Producto' : 'Servicio'}
          </dt>
          <dd>{sheet.good.description}</dd>
          <dt className="font-semibold">Monto reclamado</dt>
          <dd>
            {sheet.good.amountCents === null ? 'No indicado' : formatPrice(sheet.good.amountCents)}
          </dd>
          <dt className="font-semibold">Detalle</dt>
          <dd className="whitespace-pre-line">{sheet.detail}</dd>
          <dt className="font-semibold">Pedido</dt>
          <dd className="whitespace-pre-line">{sheet.request}</dd>
        </dl>
        <p>
          Te responderemos a tu correo en un plazo no mayor a {PLAZO_RESPUESTA_DIAS_HABILES} días
          hábiles, a más tardar el <strong>{formatDay(sheet.responseDueOn)}</strong>.
        </p>
        <button type="button" className={secondaryButtonClass} onClick={() => window.print()}>
          Imprimir la hoja
        </button>
      </section>
    );
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-6">
      <ProviderData />
      {error ? <Alert kind="error">{error}</Alert> : null}

      <Fieldset legend="1. Tus datos">
        <Field
          id="c-name"
          name="name"
          label="Nombre completo"
          autoComplete="name"
          maxLength={120}
          error={errors['consumer.name']}
        />
        <div className="grid gap-4 sm:grid-cols-[12rem_1fr]">
          <div className="space-y-1">
            <label htmlFor="c-docType" className="block font-medium">
              Tipo de documento
            </label>
            <select id="c-docType" name="docType" className={selectClass} defaultValue="DNI">
              <option value="DNI">DNI</option>
              <option value="CE">Carné de extranjería</option>
              <option value="PASAPORTE">Pasaporte</option>
            </select>
          </div>
          <Field
            id="c-docNumber"
            name="docNumber"
            label="Número de documento"
            maxLength={12}
            error={errors['consumer.docNumber']}
          />
        </div>
        <Field
          id="c-address"
          name="address"
          label="Domicilio"
          autoComplete="street-address"
          maxLength={200}
          error={errors['consumer.address']}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            id="c-phone"
            name="phone"
            label="Teléfono"
            type="tel"
            autoComplete="tel"
            maxLength={20}
            error={errors['consumer.phone']}
          />
          <Field
            id="c-email"
            name="email"
            label="Correo"
            type="email"
            autoComplete="email"
            hint="Aquí te enviaremos la copia y la respuesta."
            error={errors['consumer.email']}
          />
        </div>
        <label className="flex min-h-11 items-center gap-2">
          <input
            type="checkbox"
            className="h-5 w-5"
            checked={minor}
            onChange={(e) => setMinor(e.target.checked)}
          />
          Soy menor de edad
        </label>
        {minor ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              id="c-guardianName"
              name="guardianName"
              label="Nombre de tu madre, padre o apoderado"
              maxLength={120}
              error={errors['consumer.guardianName']}
            />
            <Field
              id="c-guardianDoc"
              name="guardianDoc"
              label="Su número de documento"
              maxLength={12}
              error={errors['consumer.guardianDoc']}
            />
          </div>
        ) : null}
      </Fieldset>

      <Fieldset legend="2. Producto o servicio contratado">
        <fieldset className="flex flex-wrap gap-4">
          <legend className="mb-1 font-medium">Es un</legend>
          <label className="flex min-h-11 items-center gap-2">
            <input
              type="radio"
              name="goodKind"
              value="service"
              defaultChecked
              className="h-5 w-5"
            />
            Servicio (un curso)
          </label>
          <label className="flex min-h-11 items-center gap-2">
            <input type="radio" name="goodKind" value="product" className="h-5 w-5" />
            Producto
          </label>
        </fieldset>
        <Field
          id="c-description"
          name="description"
          label="Curso o servicio"
          maxLength={200}
          error={errors['good.description']}
        />
        <Field
          id="c-amount"
          name="amount"
          label="Monto reclamado en soles (opcional)"
          inputMode="decimal"
          hint="Por ejemplo 49.90. Déjalo vacío si no aplica."
          error={errors['good.amountCents']}
        />
      </Fieldset>

      <Fieldset legend="3. Detalle">
        <fieldset className="space-y-2">
          <legend className="mb-1 font-medium">Tipo</legend>
          <label className="flex min-h-11 items-start gap-2">
            <input
              type="radio"
              name="kind"
              value="reclamo"
              defaultChecked
              className="mt-1 h-5 w-5"
            />
            <span>
              <strong>Reclamo</strong>: disconformidad con el curso o servicio contratado.
            </span>
          </label>
          <label className="flex min-h-11 items-start gap-2">
            <input type="radio" name="kind" value="queja" className="mt-1 h-5 w-5" />
            <span>
              <strong>Queja</strong>: disconformidad que no se relaciona con el curso o servicio, o
              malestar con la atención al público.
            </span>
          </label>
        </fieldset>
        <Area
          id="c-detail"
          name="detail"
          label="Detalle"
          hint="Cuéntanos qué ocurrió (entre 20 y 3000 caracteres)."
          maxLength={3000}
          error={errors['detail']}
        />
        <Area
          id="c-request"
          name="request"
          label="Pedido"
          hint="¿Qué solución esperas?"
          maxLength={1000}
          error={errors['request']}
        />
      </Fieldset>

      <div className="space-y-1">
        <label className="flex min-h-11 items-start gap-2">
          <input
            type="checkbox"
            name="accepted"
            className="mt-1 h-5 w-5"
            aria-invalid={errors['accepted'] ? true : undefined}
            aria-describedby={errors['accepted'] ? 'c-accepted-error' : undefined}
          />
          <span>Declaro que los datos de esta hoja son correctos.</span>
        </label>
        {errors['accepted'] ? (
          <p id="c-accepted-error" className="text-sm font-semibold text-danger-ink">
            {errors['accepted']}
          </p>
        ) : null}
      </div>

      <p className="text-sm text-muted">
        El proveedor responde en un plazo no mayor a {PLAZO_RESPUESTA_DIAS_HABILES} días hábiles. La
        formulación del reclamo no impide acudir a otras vías de solución de controversias ni es
        requisito previo para interponer una denuncia ante el INDECOPI.
      </p>
      <Button type="submit" disabled={busy}>
        {busy ? 'Enviando…' : 'Enviar la hoja'}
      </Button>
    </form>
  );
}
