import { describe, expect, it } from 'vitest';
import {
  complaintNumber,
  limaYear,
  responseDeadline,
  validateComplaint,
  type ComplaintInput,
} from '../../../src/domain/complaint.js';
import { DomainError } from '../../../src/domain/errors.js';

// Spec 018 (US2): Libro de Reclamaciones virtual.

const base = (): ComplaintInput => ({
  consumer: {
    name: 'Ana Quispe Huamán',
    docType: 'DNI',
    docNumber: '12345678',
    address: 'Jr. Lima 123, Ayacucho',
    phone: '966 123 456',
    email: 'ana@example.com',
    isMinor: false,
  },
  good: { kind: 'service', amountCents: 4900, description: 'Curso Introducción a SQL' },
  kind: 'reclamo',
  detail: 'Pagué el curso y no puedo ver la segunda clase desde hace tres días.',
  request: 'Que habiliten la clase o me devuelvan el pago.',
  accepted: true,
});
const fields = (fn: () => unknown) => {
  try {
    fn();
    return [];
  } catch (e) {
    expect(e).toBeInstanceOf(DomainError);
    expect((e as DomainError).code).toBe('VALIDATION_ERROR');
    return ((e as DomainError).details as Array<{ campo: string }>).map((d) => d.campo);
  }
};

describe('validateComplaint', () => {
  it('acepta un reclamo completo y normaliza espacios y correo', () => {
    const v = validateComplaint({
      ...base(),
      consumer: { ...base().consumer, name: '  Ana  Quispe ', email: ' ANA@Example.com ' },
    });
    expect(v.consumer).toMatchObject({ name: 'Ana Quispe', email: 'ana@example.com' });
    expect(v.consumer.guardianName).toBeNull();
  });

  it('señala cada campo inválido', () => {
    const bad = base();
    bad.consumer = {
      ...bad.consumer,
      name: 'A',
      docNumber: '123',
      email: 'no-es-correo',
      address: '',
      phone: 'x',
    };
    bad.good = { kind: 'service', amountCents: -1, description: '' };
    bad.detail = 'corto';
    bad.request = '';
    bad.accepted = false;
    expect(fields(() => validateComplaint(bad)).sort()).toEqual(
      [
        'accepted',
        'consumer.address',
        'consumer.docNumber',
        'consumer.email',
        'consumer.name',
        'consumer.phone',
        'detail',
        'good.amountCents',
        'good.description',
        'request',
      ].sort(),
    );
  });

  it('el documento se valida según su tipo', () => {
    const doc = (docType: 'DNI' | 'CE' | 'PASAPORTE', docNumber: string) =>
      fields(() =>
        validateComplaint({ ...base(), consumer: { ...base().consumer, docType, docNumber } }),
      );
    expect(doc('DNI', '1234567A')).toEqual(['consumer.docNumber']);
    expect(doc('CE', '001234567')).toEqual([]);
    expect(doc('PASAPORTE', 'AB12345')).toEqual([]);
    expect(doc('PASAPORTE', 'AB-1')).toEqual(['consumer.docNumber']);
  });

  it('un menor de edad exige los datos de su madre, padre o apoderado', () => {
    const minor = { ...base(), consumer: { ...base().consumer, isMinor: true } };
    expect(fields(() => validateComplaint(minor)).sort()).toEqual([
      'consumer.guardianDoc',
      'consumer.guardianName',
    ]);
    const ok = validateComplaint({
      ...minor,
      consumer: { ...minor.consumer, guardianName: 'Rosa Huamán', guardianDoc: '87654321' },
    });
    expect(ok.consumer.guardianName).toBe('Rosa Huamán');
  });

  it('el monto es opcional (queja) y la queja se acepta', () => {
    const q = validateComplaint({
      ...base(),
      kind: 'queja',
      good: { kind: 'service', amountCents: null, description: 'Atención por correo' },
    });
    expect(q.good.amountCents).toBeNull();
    expect(q.kind).toBe('queja');
  });
});

describe('número y plazo', () => {
  it('número correlativo de 6 dígitos con el año', () => {
    expect(complaintNumber(1, 2026)).toBe('000001-2026');
    expect(complaintNumber(1234567, 2027)).toBe('1234567-2027');
  });
  it('el año es el de Lima (UTC-5)', () => {
    expect(limaYear(new Date('2027-01-01T03:00:00Z'))).toBe(2026);
    expect(limaYear(new Date('2027-01-01T06:00:00Z'))).toBe(2027);
  });
  it('plazo de respuesta: 15 días hábiles sin sábados ni domingos, en fecha de Lima', () => {
    // Viernes 11/12/2026 en Lima → 15 hábiles después: viernes 1/1/2027
    expect(responseDeadline(new Date('2026-12-11T15:00:00Z'))).toBe('2027-01-01');
    // Sábado: se cuenta desde el lunes siguiente
    expect(responseDeadline(new Date('2026-12-12T15:00:00Z'))).toBe('2027-01-01');
    // Jueves 10/12 a las 23:00 de Lima (04:00Z del 11) sigue siendo jueves
    expect(responseDeadline(new Date('2026-12-11T04:00:00Z'))).toBe('2026-12-31');
  });
});
