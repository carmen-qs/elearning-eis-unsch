export type EmailType =
  | 'verify_email'
  | 'reset_password'
  // Spec 017
  | 'teacher_invitation'
  | 'teacher_application_approved'
  | 'teacher_application_rejected';

export interface EmailMessage {
  type: EmailType;
  to: string;
  name: string;
  /** Enlace (con el token en claro, si lo lleva): nunca registrar en logs. */
  link: string;
  /** Vencimiento del enlace; los avisos sin token no lo llevan. */
  expiresAt?: Date;
  /** `teacher_invitation`: quién invita. */
  inviterName?: string;
  /** `teacher_application_rejected`: el motivo. */
  reason?: string;
  requestId: string;
  locale: 'es';
}

export interface EmailSender {
  send(message: EmailMessage): Promise<void>;
}
