import type { Notification } from './notification.js';

export interface RenderContext {
  /** Nombre del destinatario. */
  name: string;
  /** Título del curso cuando la plantilla lo necesita y la notificación solo trae el slug. */
  courseTitle?: string | undefined;
  /** URL pública de la web (sin barra final). */
  webUrl: string;
}

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

/** Escapa los valores que vienen de personas (nombres, motivos, títulos) antes de ir al HTML. */
export const escapeHtml = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const dateFmt = new Intl.DateTimeFormat('es-PE', {
  dateStyle: 'long',
  timeStyle: 'short',
  timeZone: 'America/Lima',
});
const dayFmt = new Intl.DateTimeFormat('es-PE', { dateStyle: 'long', timeZone: 'America/Lima' });
const money = (cents: number, currency: string) =>
  currency === 'PEN' ? `S/ ${(cents / 100).toFixed(2)}` : `${(cents / 100).toFixed(2)} ${currency}`;

function layout(
  title: string,
  paragraphs: string[],
  action?: { label: string; url: string },
): { text: string; html: string } {
  const text = [
    title,
    '',
    ...paragraphs,
    ...(action ? ['', `${action.label}: ${action.url}`] : []),
    '',
    '— Escuela de Ingeniería de Sistemas, UNSCH',
  ].join('\n');
  const html = `<!doctype html><html lang="es"><body style="font-family:Arial,Helvetica,sans-serif;color:#1a2540;max-width:560px;margin:auto;padding:16px"><h1 style="font-size:20px">${escapeHtml(title)}</h1>${paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('')}${action ? `<p><a href="${escapeHtml(action.url)}" style="display:inline-block;background:#1a2540;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">${escapeHtml(action.label)}</a></p><p style="font-size:12px;color:#555">Si el botón no funciona, copia este enlace: ${escapeHtml(action.url)}</p>` : ''}<hr><p style="font-size:12px;color:#555">Escuela de Ingeniería de Sistemas, UNSCH</p></body></html>`;
  return { text, html };
}

/** Plantillas en español (RF-20). Funciones puras: el mismo dato siempre da el mismo correo. */
/** Sin saltos de línea ni caracteres de control: el asunto nunca puede inyectar cabeceras. */
const oneLine = (s: string) =>
  [...s]
    .map((ch) => {
      const c = ch.codePointAt(0) as number;
      return c < 0x20 || c === 0x7f || c === 0x2028 || c === 0x2029 ? ' ' : ch;
    })
    .join('')
    .replace(/ {2,}/g, ' ')
    .trim()
    .slice(0, 200);

export function renderEmail(n: Notification, ctx: RenderContext): RenderedEmail {
  const e = renderRaw(n, ctx);
  return { ...e, subject: oneLine(e.subject) };
}

function renderRaw(n: Notification, ctx: RenderContext): RenderedEmail {
  const v = n.vars;
  const hello = `Hola ${ctx.name},`;
  const course = ctx.courseTitle ?? v['courseTitle'] ?? v['courseSlug'] ?? v['slug'] ?? 'tu curso';
  switch (n.kind) {
    case 'verify_email': {
      const subject = 'Verifica tu correo — EIS UNSCH';
      return {
        subject,
        ...layout(
          'Verifica tu correo',
          [
            hello,
            'Gracias por registrarte en la plataforma de cursos de la Escuela de Ingeniería de Sistemas.',
            `El enlace vence el ${dateFmt.format(new Date(v['expiresAt'] as string))}.`,
          ],
          { label: 'Verificar mi correo', url: v['link'] as string },
        ),
      };
    }
    case 'reset_password': {
      const subject = 'Restablece tu contraseña — EIS UNSCH';
      return {
        subject,
        ...layout(
          'Restablece tu contraseña',
          [
            hello,
            'Recibimos una solicitud para restablecer tu contraseña. Si no fuiste tú, ignora este mensaje.',
            `El enlace vence el ${dateFmt.format(new Date(v['expiresAt'] as string))}.`,
          ],
          { label: 'Crear una contraseña nueva', url: v['link'] as string },
        ),
      };
    }
    case 'purchase_confirmed': {
      const subject = `Compra confirmada: ${course}`;
      return {
        subject,
        ...layout(
          '¡Compra confirmada!',
          [
            hello,
            `Tu pago de ${money(Number(v['amountCents']), v['currency'] as string)} por el curso «${course}» fue confirmado el ${dateFmt.format(new Date(v['paidAt'] as string))}.`,
            'Ya puedes empezar a ver las clases.',
          ],
          { label: 'Ir a mis cursos', url: `${ctx.webUrl}/mis-cursos` },
        ),
      };
    }
    case 'certificate_issued': {
      const subject = `Tu certificado de «${course}»`;
      const url = `${ctx.webUrl}/verificar/${encodeURIComponent(v['code'] as string)}`;
      return {
        subject,
        ...layout(
          '¡Felicitaciones, completaste el curso!',
          [
            hello,
            `Emitimos tu certificado del curso «${course}» el ${dayFmt.format(new Date(v['issuedAt'] as string))}.`,
            `Código de verificación: ${v['code']}`,
          ],
          { label: 'Ver y compartir mi certificado', url },
        ),
      };
    }
    case 'course_published': {
      const subject = `Tu curso fue autorizado: ${course}`;
      return {
        subject,
        ...layout(
          'Tu curso fue autorizado',
          [
            hello,
            `La Dirección de Escuela autorizó el curso «${course}». Ya está publicado en el catálogo.`,
          ],
          {
            label: 'Ver el curso',
            url: `${ctx.webUrl}/cursos/${encodeURIComponent(v['slug'] as string)}`,
          },
        ),
      };
    }
    case 'course_change_approved': {
      const subject = `Cambio autorizado: ${course}`;
      return {
        subject,
        ...layout(
          'Cambio autorizado',
          [
            hello,
            `La Dirección de Escuela autorizó los cambios de precio, modalidad o ventana del curso «${course}». Ya rigen en el catálogo.`,
          ],
          {
            label: 'Ver el curso',
            url: `${ctx.webUrl}/cursos/${encodeURIComponent(v['slug'] as string)}`,
          },
        ),
      };
    }
    case 'course_rejected': {
      const what =
        v['submissionKind'] === 'change' ? 'los cambios solicitados en' : 'la publicación de';
      const subject = `Decisión sobre tu curso: ${course}`;
      return {
        subject,
        ...layout('La Dirección rechazó tu solicitud', [
          hello,
          `La Dirección de Escuela rechazó ${what} «${course}».`,
          `Motivo: ${v['reason']}`,
          'Puedes corregir lo indicado y volver a enviarlo a revisión.',
        ]),
      };
    }
    case 'teacher_invitation': {
      return {
        subject: 'Te invitan a enseñar en EIS UNSCH',
        ...layout(
          'Te invitan a ser docente',
          [
            hello,
            `${v['inviterName']} te invita a ser docente en la plataforma de cursos de la Escuela de Ingeniería de Sistemas de la UNSCH.`,
            'Al aceptar podrás crear cursos; cada curso y cada cambio los revisa la Dirección antes de publicarse.',
            `La invitación vence el ${dateFmt.format(new Date(v['expiresAt'] as string))}. Si no esperabas este correo, ignóralo.`,
          ],
          { label: 'Aceptar la invitación', url: v['link'] as string },
        ),
      };
    }
    case 'teacher_application_approved': {
      return {
        subject: 'Tu postulación para enseñar fue aprobada',
        ...layout(
          '¡Bienvenido como docente!',
          [
            hello,
            'La Dirección de Escuela aprobó tu postulación. Ya puedes crear tu primer curso y enviarlo a revisión.',
          ],
          { label: 'Ir a mi panel docente', url: v['link'] as string },
        ),
      };
    }
    case 'teacher_application_rejected': {
      return {
        subject: 'Decisión sobre tu postulación para enseñar',
        ...layout('La Dirección no aprobó tu postulación', [
          hello,
          'Gracias por tu interés en enseñar en la Escuela de Ingeniería de Sistemas.',
          `Motivo: ${v['reason']}`,
          'Podrás volver a postular dentro de 30 días.',
        ]),
      };
    }
    case 'complaint_copy': {
      const what = v['kind'] === 'queja' ? 'queja' : 'reclamo';
      const due = dayFmt.format(new Date(`${v['responseDueOn']}T12:00:00-05:00`));
      return {
        subject: `Copia de tu ${what} N.° ${v['number']}`,
        ...layout(`Libro de Reclamaciones — Hoja N.° ${v['number']}`, [
          hello,
          `Registramos tu ${what} el ${dateFmt.format(new Date(v['filedAt'] as string))}. Esta es la copia de tu hoja.`,
          `Documento: ${v['document']}`,
          `${v['goodKind'] === 'product' ? 'Producto' : 'Servicio'} contratado: ${v['description']}`,
          `Monto reclamado: ${v['amountCents'] ? money(Number(v['amountCents']), 'PEN') : 'no indicado'}`,
          `Detalle: ${v['detail']}`,
          `Pedido: ${v['request']}`,
          `Te responderemos a este correo en un plazo no mayor a 15 días hábiles, a más tardar el ${due}.`,
          'Presentar un reclamo no impide acudir a otras vías de solución de controversias ni es requisito previo para interponer una denuncia ante el INDECOPI.',
        ]),
      };
    }
    case 'free_access_expiring': {
      const subject = `Tu acceso gratuito a «${course}» está por cerrar`;
      return {
        subject,
        ...layout(
          'Tu acceso gratuito está por cerrar',
          [
            hello,
            `Tu acceso gratuito al curso «${course}» cierra el ${dateFmt.format(new Date(v['expiresAt'] as string))}.`,
            'Aprovecha para terminar las clases y obtener tu certificado.',
          ],
          { label: 'Continuar el curso', url: `${ctx.webUrl}/mis-cursos` },
        ),
      };
    }
  }
}
