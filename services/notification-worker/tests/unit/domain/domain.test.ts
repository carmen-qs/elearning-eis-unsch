import { describe, expect, it } from 'vitest';
import { MalformedMessageError, type Notification } from '../../../src/domain/notification.js';
import { STREAMS, planMessage } from '../../../src/domain/planner.js';
import { escapeHtml, renderEmail } from '../../../src/domain/templates.js';

const U = '11111111-1111-4111-8111-111111111111';
const C = '22222222-2222-4222-8222-222222222222';
const msg = (type: string, payload: object, extra: Record<string, string> = {}) => ({
  type,
  occurredAt: '2026-12-01T10:00:00.000Z',
  requestId: 'r1',
  payload: JSON.stringify(payload),
  ...extra,
});

describe('planMessage', () => {
  it('auth: correos de verificación y recuperación con destinatario directo', () => {
    const p = planMessage(STREAMS.email, {
      type: 'verify_email',
      to: 'ana@unsch.edu.pe',
      name: 'Ana',
      link: 'https://x/verificar?t=abc',
      expiresAt: '2026-12-02T00:00:00.000Z',
      requestId: 'req-9',
      locale: 'es',
    });
    expect(p).toMatchObject({
      type: 'notify',
      notification: {
        kind: 'verify_email',
        dedupeKey: 'email:verify_email:req-9',
        recipient: { email: 'ana@unsch.edu.pe', name: 'Ana' },
      },
    });
    expect(
      planMessage(STREAMS.email, {
        type: 'reset_password',
        to: 'a@b.pe',
        name: 'A',
        link: 'l',
        expiresAt: '2026-12-02T00:00:00Z',
        requestId: 'r2',
      }),
    ).toMatchObject({ notification: { kind: 'reset_password' } });
    expect(planMessage(STREAMS.email, { type: 'otro' })).toEqual({ type: 'ignore' });
  });
  it('purchase: payment.confirmed notifica; enrollment.created gratuita registra el vencimiento; el resto se ignora', () => {
    const paid = planMessage(
      STREAMS.purchase,
      msg('payment.confirmed', {
        paymentId: C,
        userId: U,
        courseSlug: 'algoritmos',
        amountCents: 9900,
        currency: 'PEN',
        paidAt: '2026-12-01T09:00:00Z',
      }),
    );
    expect(paid).toMatchObject({
      type: 'notify',
      notification: {
        kind: 'purchase_confirmed',
        dedupeKey: `payment:${C}`,
        recipient: { userId: U },
        vars: { amountCents: '9900', courseSlug: 'algoritmos' },
      },
    });
    const free = planMessage(
      STREAMS.purchase,
      msg('enrollment.created', {
        enrollmentId: C,
        userId: U,
        courseId: C,
        courseSlug: 'intro',
        type: 'FREE',
        expiresAt: '2026-12-10T00:00:00Z',
      }),
    );
    expect(free).toMatchObject({
      type: 'register_expiration',
      enrollmentId: C,
      courseSlug: 'intro',
    });
    expect(
      planMessage(
        STREAMS.purchase,
        msg('enrollment.created', {
          enrollmentId: C,
          userId: U,
          courseId: C,
          courseSlug: 'x',
          type: 'PAID',
          expiresAt: null,
        }),
      ),
    ).toEqual({ type: 'ignore' });
    expect(planMessage(STREAMS.purchase, msg('enrollment.expired', {}))).toEqual({
      type: 'ignore',
    });
  });
  it('certificate y catalog', () => {
    expect(
      planMessage(
        STREAMS.certificate,
        msg('certificate.issued', {
          code: 'EIS-AAAA-BBBB-CCCC',
          userId: U,
          courseId: C,
          courseTitle: 'Algoritmos',
          issuedAt: '2026-12-01T10:00:00Z',
        }),
      ),
    ).toMatchObject({
      notification: { kind: 'certificate_issued', dedupeKey: 'certificate:EIS-AAAA-BBBB-CCCC' },
    });
    const base = { courseId: C, slug: 'algoritmos', title: 'Algoritmos', teacherId: U };
    expect(planMessage(STREAMS.catalog, msg('course.published', base))).toMatchObject({
      notification: {
        kind: 'course_published',
        dedupeKey: `published:${C}`,
        recipient: { userId: U },
      },
    });
    expect(planMessage(STREAMS.catalog, msg('course.change_approved', base))).toMatchObject({
      notification: { kind: 'course_change_approved' },
    });
    expect(
      planMessage(
        STREAMS.catalog,
        msg('course.rejected', { ...base, kind: 'change', reason: 'Precio bajo' }),
      ),
    ).toMatchObject({
      notification: {
        kind: 'course_rejected',
        vars: { reason: 'Precio bajo', submissionKind: 'change' },
      },
    });
    expect(planMessage(STREAMS.catalog, msg('course.reviewed', base))).toEqual({ type: 'ignore' });
    expect(planMessage('otro:stream', {})).toEqual({ type: 'ignore' });
  });
  it('una republicación del mismo evento da la misma clave de deduplicación', () => {
    const a = planMessage(
      STREAMS.catalog,
      msg('course.rejected', {
        courseId: C,
        slug: 's',
        title: 't',
        teacherId: U,
        kind: 'initial',
        reason: 'x',
      }),
    );
    const b = planMessage(
      STREAMS.catalog,
      msg('course.rejected', {
        courseId: C,
        slug: 's',
        title: 't',
        teacherId: U,
        kind: 'initial',
        reason: 'x',
      }),
    );
    expect((a as { notification: Notification }).notification.dedupeKey).toBe(
      (b as { notification: Notification }).notification.dedupeKey,
    );
  });
  it('descarta lo malformado', () => {
    const bad: Array<[string, Record<string, string>]> = [
      [
        STREAMS.email,
        {
          type: 'verify_email',
          to: 'sin-arroba',
          name: 'A',
          link: 'l',
          expiresAt: '2026-12-02T00:00:00Z',
          requestId: 'r',
        },
      ],
      [
        STREAMS.email,
        {
          type: 'verify_email',
          to: 'a@b.pe',
          name: 'A',
          link: 'l',
          expiresAt: 'ayer',
          requestId: 'r',
        },
      ],
      [STREAMS.purchase, msg('payment.confirmed', { paymentId: 'no-uuid' })],
      [STREAMS.purchase, { type: 'payment.confirmed', occurredAt: 'x', payload: '{no json' }],
      [STREAMS.certificate, msg('certificate.issued', { code: 5 })],
      [
        STREAMS.catalog,
        msg('course.rejected', { courseId: C, slug: 's', title: 't', teacherId: U }),
      ],
    ];
    for (const [s, f] of bad)
      expect(() => planMessage(s, f), JSON.stringify(f)).toThrow(MalformedMessageError);
  });
});

describe('renderEmail (español, con escape)', () => {
  const ctx = { name: 'Ana <script>', webUrl: 'https://eis.test' };
  const mk = (kind: Notification['kind'], vars: Record<string, string>): Notification => ({
    dedupeKey: 'k',
    kind,
    recipient: { userId: U },
    vars,
  });
  const cases: Array<[Notification['kind'], Record<string, string>, RegExp]> = [
    [
      'verify_email',
      { link: 'https://eis.test/verificar?t=1', expiresAt: '2026-12-02T10:00:00Z' },
      /Verifica tu correo/,
    ],
    [
      'reset_password',
      { link: 'https://eis.test/r?t=1', expiresAt: '2026-12-02T10:00:00Z' },
      /contraseña/,
    ],
    [
      'purchase_confirmed',
      {
        courseSlug: 'algoritmos',
        amountCents: '9950',
        currency: 'PEN',
        paidAt: '2026-12-01T10:00:00Z',
      },
      /S\/ 99\.50/,
    ],
    [
      'certificate_issued',
      { code: 'EIS-AAAA-BBBB-CCCC', courseTitle: 'Algoritmos', issuedAt: '2026-12-01T10:00:00Z' },
      /EIS-AAAA-BBBB-CCCC/,
    ],
    ['course_published', { courseTitle: 'Algoritmos', slug: 'algoritmos' }, /autorizado/],
    [
      'course_change_approved',
      { courseTitle: 'Algoritmos', slug: 'algoritmos' },
      /Cambio autorizado/,
    ],
    [
      'course_rejected',
      {
        courseTitle: 'Algoritmos',
        slug: 'algoritmos',
        reason: 'Falta contenido',
        submissionKind: 'initial',
      },
      /Falta contenido/,
    ],
    [
      'free_access_expiring',
      { courseSlug: 'intro', expiresAt: '2026-12-04T10:00:00Z' },
      /cierra el/,
    ],
  ];
  it.each(cases)('%s tiene asunto, texto y HTML en español', (kind, vars, re) => {
    const e = renderEmail(mk(kind, vars), { ...ctx, courseTitle: 'Algoritmos <b>' });
    expect(e.subject.length).toBeGreaterThan(5);
    expect(e.text).toMatch(re);
    expect(e.html).toContain('lang="es"');
    expect(e.text).toContain('Escuela de Ingeniería de Sistemas');
    // todo valor de persona va escapado en el HTML
    expect(e.html).not.toContain('<script>');
    expect(e.html).not.toContain('<b>');
  });
  it('el motivo del rechazo y los enlaces se escapan', () => {
    const e = renderEmail(
      mk('course_rejected', {
        courseTitle: 'T',
        slug: 's',
        reason: '<img src=x onerror=alert(1)> & "comillas"',
        submissionKind: 'initial',
      }),
      ctx,
    );
    expect(e.html).toContain('&lt;img src=x onerror=alert(1)&gt; &amp; &quot;comillas&quot;');
    expect(e.html).not.toContain('<img');
    const link = renderEmail(
      mk('verify_email', { link: 'https://x/?a=1&b="2"', expiresAt: '2026-12-02T10:00:00Z' }),
      ctx,
    );
    expect(link.html).toContain('href="https://x/?a=1&amp;b=&quot;2&quot;"');
  });
  it('el asunto no puede inyectar cabeceras (sin saltos de línea) y los enlaces codifican slug y código', () => {
    const e = renderEmail(
      mk('course_published', { courseTitle: 'Curso\r\nBcc: atacante@x.pe', slug: 'a b/../c?x=1' }),
      { name: 'A', webUrl: 'https://eis.test' },
    );
    expect(e.subject).not.toMatch(/[\r\n]/);
    expect(e.text).toContain('https://eis.test/cursos/a%20b%2F..%2Fc%3Fx%3D1');
  });
  it('escapeHtml', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;',
    );
  });
});
