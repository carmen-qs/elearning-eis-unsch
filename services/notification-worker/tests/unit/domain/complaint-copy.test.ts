import { describe, expect, it } from 'vitest';
import { MalformedMessageError } from '../../../src/domain/notification.js';
import { STREAMS, planMessage } from '../../../src/domain/planner.js';
import { renderEmail } from '../../../src/domain/templates.js';

// Spec 018 (US2, FR-005): copia del Libro de Reclamaciones al consumidor.

const payload = {
  complaintId: '0b8f3c7e-1111-4111-8111-111111111111',
  number: '000007-2026',
  kind: 'reclamo',
  email: 'ana@example.com',
  name: 'Ana <Quispe>',
  filedAt: '2026-12-11T15:00:00.000Z',
  responseDueOn: '2027-01-01',
  document: 'DNI 12345678',
  goodKind: 'service',
  description: 'Introducción a SQL',
  amountCents: 4900,
  detail: 'No puedo ver la segunda clase.',
  request: 'Que la habiliten.',
};
const msg = (p: object) => ({
  type: 'complaint.filed',
  occurredAt: '2026-12-11T15:00:00.000Z',
  requestId: 'r',
  payload: JSON.stringify(p),
});

describe('complaint.filed', () => {
  it('se envía al correo del consumidor, una vez por número', () => {
    const plan = planMessage(STREAMS.purchase, msg(payload));
    expect(plan).toMatchObject({
      type: 'notify',
      notification: {
        kind: 'complaint_copy',
        dedupeKey: 'complaint:000007-2026',
        recipient: { email: 'ana@example.com', name: 'Ana <Quispe>' },
        vars: { number: '000007-2026', kind: 'reclamo', amountCents: '4900' },
      },
    });
    expect(() => planMessage(STREAMS.purchase, msg({ ...payload, number: '' }))).toThrow(
      MalformedMessageError,
    );
    expect(() => planMessage(STREAMS.purchase, msg({ ...payload, email: 'x' }))).toThrow(
      MalformedMessageError,
    );
  });

  it('la copia en español lleva el número, la hoja completa y el plazo; escapa el HTML', () => {
    const plan = planMessage(STREAMS.purchase, msg(payload));
    if (plan.type !== 'notify') throw new Error('sin correo');
    const mail = renderEmail(plan.notification, {
      name: 'Ana <Quispe>',
      webUrl: 'https://eis.test',
    });
    expect(mail.subject).toBe('Copia de tu reclamo N.° 000007-2026');
    for (const t of [
      'N.° 000007-2026',
      'DNI 12345678',
      'Introducción a SQL',
      'S/ 49.00',
      'No puedo ver la segunda clase.',
      'Que la habiliten.',
      '1 de enero de 2027',
      '15 días hábiles',
    ])
      expect(mail.text).toContain(t);
    expect(mail.html).toContain('Ana &lt;Quispe&gt;');
    expect(mail.html).not.toContain('<Quispe>');
  });

  it('queja sin monto', () => {
    const plan = planMessage(
      STREAMS.purchase,
      msg({ ...payload, kind: 'queja', amountCents: null }),
    );
    if (plan.type !== 'notify') throw new Error('sin correo');
    const mail = renderEmail(plan.notification, { name: 'Ana', webUrl: 'https://eis.test' });
    expect(mail.subject).toBe('Copia de tu queja N.° 000007-2026');
    expect(mail.text).toContain('Monto reclamado: no indicado');
  });
});
