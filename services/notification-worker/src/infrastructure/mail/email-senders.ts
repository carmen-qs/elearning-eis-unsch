import nodemailer, { type Transporter } from 'nodemailer';
import type { EmailSender, OutgoingEmail } from '../../application/ports/index.js';

export interface SmtpOptions {
  host: string;
  port: number;
  secure: boolean;
  user?: string | undefined;
  password?: string | undefined;
  from: string;
}

/** SMTP real (Mailpit en desarrollo, cualquier proveedor en producción) por variables de entorno. */
export class SmtpEmailSender implements EmailSender {
  private readonly transport: Transporter;
  constructor(private readonly o: SmtpOptions) {
    this.transport = nodemailer.createTransport({
      host: o.host,
      port: o.port,
      secure: o.secure,
      ...(o.user ? { auth: { user: o.user, pass: o.password ?? '' } } : {}),
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
  }
  async send(e: OutgoingEmail) {
    await this.transport.sendMail({
      from: this.o.from,
      to: e.to,
      subject: e.subject,
      text: e.text,
      html: e.html,
    });
  }
  close() {
    this.transport.close();
  }
}

/** Pruebas y desarrollo sin SMTP: guarda los correos en memoria. */
export class FakeEmailSender implements EmailSender {
  sent: OutgoingEmail[] = [];
  failWith: Error | undefined;
  failTimes = 0;
  async send(e: OutgoingEmail) {
    if (this.failWith && (this.failTimes === 0 || this.failTimes-- > 0)) throw this.failWith;
    this.sent.push(e);
  }
}
