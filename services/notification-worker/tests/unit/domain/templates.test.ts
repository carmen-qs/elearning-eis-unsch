import { describe, expect, it } from 'vitest';
import { MalformedMessageError } from '../../../src/domain/notification.js';
import { STREAMS, planMessage } from '../../../src/domain/planner.js';
import { renderEmail } from '../../../src/domain/templates.js';

// Spec 017: correos de incorporación de docentes (stream `notifications:email`, contracts/auth-onboarding.md).

const base = { to: 'luis@unsch.edu.pe', name: 'Luis', requestId: 'req-7', locale: 'es' };
const ctx = { name: 'Luis', webUrl: 'https://eis.test' };

describe('teacher_invitation', () => {
  const fields = {
    ...base,
    type: 'teacher_invitation',
    link: 'https://eis.test/invitacion/abc123',
    expiresAt: '2026-12-18T17:00:00.000Z',
    inviterName: 'Dirección de Escuela',
  };

  it('el planner la acepta con quién invita, el enlace y el vencimiento', () => {
    expect(planMessage(STREAMS.email, fields)).toEqual({
      type: 'notify',
      notification: {
        dedupeKey: 'email:teacher_invitation:req-7',
        kind: 'teacher_invitation',
        recipient: { email: 'luis@unsch.edu.pe', name: 'Luis' },
        vars: {
          link: 'https://eis.test/invitacion/abc123',
          expiresAt: '2026-12-18T17:00:00.000Z',
          inviterName: 'Dirección de Escuela',
        },
      },
    });
    expect(() => planMessage(STREAMS.email, { ...fields, inviterName: '' })).toThrow(
      MalformedMessageError,
    );
  });

  it('en español, con quién invita, el enlace y la fecha de vencimiento', () => {
    const p = planMessage(STREAMS.email, fields);
    if (p.type !== 'notify') throw new Error('esperaba notify');
    const e = renderEmail(p.notification, ctx);
    expect(e.subject).toBe('Te invitan a enseñar en EIS UNSCH');
    expect(e.text).toContain('Hola Luis,');
    expect(e.text).toContain('Dirección de Escuela te invita a ser docente');
    expect(e.text).toContain('Aceptar la invitación: https://eis.test/invitacion/abc123');
    expect(e.text).toContain('vence el 18 de diciembre de 2026');
    expect(e.html).toContain('lang="es"');
    expect(e.html).toContain('href="https://eis.test/invitacion/abc123"');
  });

  it('escapa el nombre de quien invita en el HTML', () => {
    const p = planMessage(STREAMS.email, { ...fields, inviterName: '<b>X</b>' });
    if (p.type !== 'notify') throw new Error('esperaba notify');
    expect(renderEmail(p.notification, ctx).html).toContain('&lt;b&gt;X&lt;/b&gt;');
  });
});

describe('decisión sobre la postulación (US1)', () => {
  it('aprobada: enlace al panel docente, sin vencimiento', () => {
    const p = planMessage(STREAMS.email, {
      ...base,
      type: 'teacher_application_approved',
      link: 'https://eis.test/docente',
      expiresAt: '',
    });
    if (p.type !== 'notify') throw new Error('esperaba notify');
    expect(p.notification.vars).toEqual({ link: 'https://eis.test/docente' });
    const e = renderEmail(p.notification, ctx);
    expect(e.subject).toBe('Tu postulación para enseñar fue aprobada');
    expect(e.text).toContain('Ir a mi panel docente: https://eis.test/docente');
  });

  it('rechazada: lleva el motivo', () => {
    const p = planMessage(STREAMS.email, {
      ...base,
      type: 'teacher_application_rejected',
      link: 'https://eis.test/ensenar',
      expiresAt: '',
      reason: 'Falta experiencia comprobable en el tema',
    });
    if (p.type !== 'notify') throw new Error('esperaba notify');
    const e = renderEmail(p.notification, ctx);
    expect(e.subject).toBe('Decisión sobre tu postulación para enseñar');
    expect(e.text).toContain('Motivo: Falta experiencia comprobable en el tema');
    expect(() =>
      planMessage(STREAMS.email, { ...base, type: 'teacher_application_rejected', link: 'x' }),
    ).toThrow(MalformedMessageError);
  });
});
