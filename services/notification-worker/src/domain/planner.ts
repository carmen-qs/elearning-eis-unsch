import { MalformedMessageError, type Plan } from './notification.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const str = (v: unknown, what: string, max = 500): string => {
  if (typeof v !== 'string' || v.length === 0 || v.length > max)
    throw new MalformedMessageError(what);
  return v;
};
const uuid = (v: unknown, what: string): string => {
  const s = str(v, what, 40);
  if (!UUID.test(s)) throw new MalformedMessageError(what);
  return s;
};
const date = (v: unknown, what: string): Date => {
  const d = new Date(str(v, what, 40));
  if (Number.isNaN(d.getTime())) throw new MalformedMessageError(what);
  return d;
};
const email = (v: unknown): string => {
  const s = str(v, 'to', 254);
  if (!/^[^\s@]+@[^\s@]+$/.test(s)) throw new MalformedMessageError('to');
  return s;
};
const json = (raw: string | undefined): Record<string, unknown> => {
  try {
    const v = JSON.parse(raw ?? '') as unknown;
    if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch {
    /* cae al error de abajo */
  }
  throw new MalformedMessageError('payload');
};

export const STREAMS = {
  email: 'notifications:email',
  purchase: 'purchase:events',
  certificate: 'certificate:events',
  catalog: 'catalog:events',
} as const;

const RELEVANT: Record<string, string[]> = {
  [STREAMS.purchase]: ['payment.confirmed', 'enrollment.created', 'complaint.filed'],
  [STREAMS.certificate]: ['certificate.issued'],
  [STREAMS.catalog]: ['course.published', 'course.change_approved', 'course.rejected'],
};

/**
 * Evento de un stream → qué hacer (notificar, registrar un vencimiento o ignorar). Puro y sin red:
 * lanza `MalformedMessageError` si los campos no son válidos. Las claves de deduplicación son de
 * negocio (no el id del mensaje) para que un evento republicado por el outbox no duplique el correo.
 */
export function planMessage(stream: string, fields: Record<string, string>): Plan {
  if (stream === STREAMS.email) {
    const type = fields['type'];
    const recipient = () => ({
      email: email(fields['to']),
      name: str(fields['name'], 'name', 120),
    });
    const dedupeKey = () => `email:${type}:${str(fields['requestId'], 'requestId', 100)}`;
    const link = () => str(fields['link'], 'link', 2_000);
    // Spec 017: incorporación de docentes
    if (type === 'teacher_invitation') {
      return {
        type: 'notify',
        notification: {
          dedupeKey: dedupeKey(),
          kind: type,
          recipient: recipient(),
          vars: {
            link: link(),
            expiresAt: date(fields['expiresAt'], 'expiresAt').toISOString(),
            inviterName: str(fields['inviterName'], 'inviterName', 120),
          },
        },
      };
    }
    if (type === 'teacher_application_approved' || type === 'teacher_application_rejected') {
      return {
        type: 'notify',
        notification: {
          dedupeKey: dedupeKey(),
          kind: type,
          recipient: recipient(),
          vars: {
            link: link(),
            ...(type === 'teacher_application_rejected'
              ? { reason: str(fields['reason'], 'reason', 500) }
              : {}),
          },
        },
      };
    }
    if (type !== 'verify_email' && type !== 'reset_password') return { type: 'ignore' };
    return {
      type: 'notify',
      notification: {
        dedupeKey: `email:${type}:${str(fields['requestId'], 'requestId', 100)}`,
        kind: type,
        recipient: { email: email(fields['to']), name: str(fields['name'], 'name', 120) },
        vars: {
          link: str(fields['link'], 'link', 2_000),
          expiresAt: date(fields['expiresAt'], 'expiresAt').toISOString(),
        },
      },
    };
  }

  const type = fields['type'];
  // Solo se interpretan los eventos que interesan; el resto se ignora sin mirar su contenido.
  if (!RELEVANT[stream]?.includes(type ?? '')) return { type: 'ignore' };
  const p = json(fields['payload']);
  const occurredAt = str(fields['occurredAt'], 'occurredAt', 40);

  if (stream === STREAMS.purchase) {
    // Spec 018: copia de la hoja del Libro de Reclamaciones al correo que dejó el consumidor.
    if (type === 'complaint.filed') {
      const number = str(p['number'], 'number', 20);
      const kind = p['kind'];
      if (kind !== 'reclamo' && kind !== 'queja') throw new MalformedMessageError('kind');
      const amount = p['amountCents'];
      if (
        amount !== null &&
        (typeof amount !== 'number' || !Number.isInteger(amount) || amount < 0)
      )
        throw new MalformedMessageError('amountCents');
      const due = str(p['responseDueOn'], 'responseDueOn', 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) throw new MalformedMessageError('responseDueOn');
      return {
        type: 'notify',
        notification: {
          dedupeKey: `complaint:${number}`,
          kind: 'complaint_copy',
          recipient: { email: email(p['email']), name: str(p['name'], 'name', 120) },
          vars: {
            number,
            kind,
            filedAt: date(p['filedAt'], 'filedAt').toISOString(),
            responseDueOn: due,
            document: str(p['document'], 'document', 40),
            goodKind: p['goodKind'] === 'product' ? 'product' : 'service',
            description: str(p['description'], 'description', 200),
            amountCents: amount === null ? '' : String(amount),
            detail: str(p['detail'], 'detail', 3_000),
            request: str(p['request'], 'request', 1_000),
          },
        },
      };
    }
    if (type === 'payment.confirmed') {
      const amount = p['amountCents'];
      if (typeof amount !== 'number' || !Number.isInteger(amount) || amount < 0)
        throw new MalformedMessageError('amountCents');
      return {
        type: 'notify',
        notification: {
          dedupeKey: `payment:${uuid(p['paymentId'], 'paymentId')}`,
          kind: 'purchase_confirmed',
          recipient: { userId: uuid(p['userId'], 'userId') },
          vars: {
            courseSlug: str(p['courseSlug'], 'courseSlug', 200),
            amountCents: String(amount),
            currency: str(p['currency'], 'currency', 3),
            paidAt: date(p['paidAt'], 'paidAt').toISOString(),
          },
        },
      };
    }
    if (type === 'enrollment.created' && p['type'] === 'FREE' && p['expiresAt']) {
      return {
        type: 'register_expiration',
        enrollmentId: uuid(p['enrollmentId'], 'enrollmentId'),
        userId: uuid(p['userId'], 'userId'),
        courseId: uuid(p['courseId'], 'courseId'),
        courseSlug: str(p['courseSlug'], 'courseSlug', 200),
        expiresAt: date(p['expiresAt'], 'expiresAt'),
      };
    }
    return { type: 'ignore' };
  }

  if (stream === STREAMS.certificate) {
    if (type !== 'certificate.issued') return { type: 'ignore' };
    return {
      type: 'notify',
      notification: {
        dedupeKey: `certificate:${str(p['code'], 'code', 20)}`,
        kind: 'certificate_issued',
        recipient: { userId: uuid(p['userId'], 'userId') },
        vars: {
          code: str(p['code'], 'code', 20),
          courseTitle: str(p['courseTitle'], 'courseTitle', 200),
          issuedAt: date(p['issuedAt'], 'issuedAt').toISOString(),
        },
      },
    };
  }

  if (stream === STREAMS.catalog) {
    if (type === 'course.published') {
      return {
        type: 'notify',
        notification: {
          dedupeKey: `published:${uuid(p['courseId'], 'courseId')}`,
          kind: 'course_published',
          recipient: { userId: uuid(p['teacherId'], 'teacherId') },
          vars: { courseTitle: str(p['title'], 'title', 200), slug: str(p['slug'], 'slug', 200) },
        },
      };
    }
    if (type === 'course.change_approved') {
      return {
        type: 'notify',
        notification: {
          dedupeKey: `change-approved:${uuid(p['courseId'], 'courseId')}:${occurredAt}`,
          kind: 'course_change_approved',
          recipient: { userId: uuid(p['teacherId'], 'teacherId') },
          vars: { courseTitle: str(p['title'], 'title', 200), slug: str(p['slug'], 'slug', 200) },
        },
      };
    }
    if (type === 'course.rejected') {
      return {
        type: 'notify',
        notification: {
          dedupeKey: `rejected:${uuid(p['courseId'], 'courseId')}:${occurredAt}`,
          kind: 'course_rejected',
          recipient: { userId: uuid(p['teacherId'], 'teacherId') },
          vars: {
            courseTitle: str(p['title'], 'title', 200),
            slug: str(p['slug'], 'slug', 200),
            reason: str(p['reason'], 'reason', 1_000),
            submissionKind: p['kind'] === 'change' ? 'change' : 'initial',
          },
        },
      };
    }
    return { type: 'ignore' };
  }
  return { type: 'ignore' };
}
