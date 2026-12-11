export type NotificationKind =
  | 'verify_email'
  | 'reset_password'
  | 'purchase_confirmed'
  | 'certificate_issued'
  | 'course_published'
  | 'course_change_approved'
  | 'course_rejected'
  | 'free_access_expiring'
  // Spec 017: incorporación de docentes
  | 'teacher_invitation'
  | 'teacher_application_approved'
  | 'teacher_application_rejected'
  // Spec 018: copia del Libro de Reclamaciones
  | 'complaint_copy';

export type Recipient = { email: string; name: string } | { userId: string };

export interface Notification {
  /** Clave de negocio: un correo por clave, aunque el evento se entregue o se republique varias veces. */
  dedupeKey: string;
  kind: NotificationKind;
  recipient: Recipient;
  /** Valores para la plantilla (strings ya validados; se escapan al renderizar). */
  vars: Record<string, string>;
}

export type Plan =
  | { type: 'notify'; notification: Notification }
  | {
      type: 'register_expiration';
      enrollmentId: string;
      userId: string;
      courseId: string;
      courseSlug: string;
      expiresAt: Date;
    }
  | { type: 'ignore' };

/** El mensaje no tiene la forma esperada: se descarta (no se reintenta). */
export class MalformedMessageError extends Error {
  constructor(what: string) {
    super(`Mensaje malformado: ${what}`);
    this.name = 'MalformedMessageError';
  }
}
