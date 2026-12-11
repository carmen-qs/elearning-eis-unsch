import { DomainError } from './errors.js';

/**
 * Spec 018 (US2): Libro de Reclamaciones virtual (Ley 29571 y D.S. 011-2011-PCM con sus modificatorias).
 * Un **reclamo** es una disconformidad con el producto o servicio; una **queja**, con algo que no es el producto o
 * servicio, o con la atención al público.
 */
export type ComplaintKind = 'reclamo' | 'queja';
export type DocType = 'DNI' | 'CE' | 'PASAPORTE';

export interface ComplaintInput {
  consumer: {
    name: string;
    docType: DocType;
    docNumber: string;
    address: string;
    phone: string;
    email: string;
    isMinor: boolean;
    guardianName?: string | null | undefined;
    guardianDoc?: string | null | undefined;
  };
  good: { kind: 'product' | 'service'; amountCents: number | null; description: string };
  kind: ComplaintKind;
  detail: string;
  request: string;
  accepted: boolean;
}

export interface ValidComplaint extends ComplaintInput {
  consumer: ComplaintInput['consumer'] & {
    guardianName: string | null;
    guardianDoc: string | null;
  };
}

/** El proveedor responde en un plazo no mayor a 15 días hábiles. */
export const RESPONSE_BUSINESS_DAYS = 15;
const LIMA_OFFSET_MS = -5 * 3_600_000;

const DOC: Record<DocType, RegExp> = {
  DNI: /^\d{8}$/,
  CE: /^[A-Za-z0-9]{8,12}$/,
  PASAPORTE: /^[A-Za-z0-9]{6,12}$/,
};
const clean = (s: unknown) => (typeof s === 'string' ? s.trim().replace(/\s+/g, ' ') : '');
const block = (s: unknown) => (typeof s === 'string' ? s.trim() : '');

export function validateComplaint(input: ComplaintInput): ValidComplaint {
  const problems: Array<{ campo: string; motivo: string }> = [];
  const bad = (campo: string, motivo: string) => problems.push({ campo, motivo });
  const c = input.consumer;
  const name = clean(c.name);
  const docNumber = clean(c.docNumber).toUpperCase();
  const address = clean(c.address);
  const phone = clean(c.phone);
  const email = clean(c.email).toLowerCase();
  const guardianName = clean(c.guardianName) || null;
  const guardianDoc = clean(c.guardianDoc).toUpperCase() || null;
  const description = clean(input.good.description);
  const detail = block(input.detail);
  const request = block(input.request);

  if (name.length < 3 || name.length > 120) bad('consumer.name', 'Escribe tu nombre completo');
  if (!DOC[c.docType]?.test(docNumber))
    bad('consumer.docNumber', 'El número de documento no es válido para el tipo elegido');
  if (address.length < 5 || address.length > 200) bad('consumer.address', 'Escribe tu domicilio');
  if (!/^\+?[\d\s-]{6,20}$/.test(phone)) bad('consumer.phone', 'Escribe un teléfono válido');
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    bad('consumer.email', 'Escribe un correo válido');
  if (c.isMinor) {
    if (!guardianName || guardianName.length < 3 || guardianName.length > 120)
      bad('consumer.guardianName', 'Escribe el nombre de tu madre, padre o apoderado');
    if (!guardianDoc || !/^[A-Z0-9]{6,12}$/.test(guardianDoc))
      bad('consumer.guardianDoc', 'Escribe el documento de tu madre, padre o apoderado');
  }
  const amount = input.good.amountCents;
  if (amount !== null && (!Number.isInteger(amount) || amount < 0 || amount > 100_000_000))
    bad('good.amountCents', 'El monto no es válido');
  if (description.length < 3 || description.length > 200)
    bad('good.description', 'Indica el curso o servicio');
  if (detail.length < 20 || detail.length > 3_000)
    bad('detail', 'Describe lo ocurrido (entre 20 y 3000 caracteres)');
  if (request.length < 5 || request.length > 1_000)
    bad('request', 'Indica tu pedido (entre 5 y 1000 caracteres)');
  if (input.accepted !== true) bad('accepted', 'Confirma que los datos son correctos');

  if (problems.length > 0)
    throw new DomainError('VALIDATION_ERROR', 'Los datos enviados no son válidos', problems);
  return {
    consumer: {
      name,
      docType: c.docType,
      docNumber,
      address,
      phone,
      email,
      isMinor: c.isMinor,
      guardianName: c.isMinor ? guardianName : null,
      guardianDoc: c.isMinor ? guardianDoc : null,
    },
    good: { kind: input.good.kind, amountCents: amount, description },
    kind: input.kind,
    detail,
    request,
    accepted: true,
  };
}

/** `000001-2026`: correlativo del año con al menos 6 dígitos. */
export const complaintNumber = (seq: number, year: number) =>
  `${String(seq).padStart(6, '0')}-${year}`;

const lima = (d: Date) => new Date(d.getTime() + LIMA_OFFSET_MS);

/** Año calendario en Lima (UTC−5, sin horario de verano): la numeración reinicia cada año. */
export const limaYear = (d: Date) => lima(d).getUTCFullYear();

/** Fecha límite de respuesta (`AAAA-MM-DD`, Lima): 15 días hábiles contados desde el día siguiente. */
export function responseDeadline(filedAt: Date): string {
  const day = lima(filedAt);
  let x = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate());
  for (let n = 0; n < RESPONSE_BUSINESS_DAYS;) {
    x += 86_400_000;
    const wd = new Date(x).getUTCDay();
    if (wd !== 0 && wd !== 6) n++;
  }
  return new Date(x).toISOString().slice(0, 10);
}
