export interface EmailMessage {
  type: 'verify_email' | 'reset_password';
  to: string;
  name: string;
  /** Enlace con el token en claro: nunca registrar en logs. */
  link: string;
  expiresAt: Date;
  requestId: string;
  locale: 'es';
}

export interface EmailSender {
  send(message: EmailMessage): Promise<void>;
}
