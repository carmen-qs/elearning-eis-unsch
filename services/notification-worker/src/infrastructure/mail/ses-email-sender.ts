import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import type { EmailSender, OutgoingEmail } from '../../application/ports/index.js';

/** Lo mínimo del cliente SESv2 que usa el adaptador (permite un cliente falso en las pruebas). */
export interface SesClientLike {
  send(command: SendEmailCommand): Promise<unknown>;
}

export interface SesOptions {
  from: string;
  /** Cliente ya creado; si falta, se crea uno con `region` y las credenciales del rol de la tarea. */
  client?: SesClientLike;
  region?: string;
}

/**
 * Amazon SES (API v2) para el demo en AWS (spec 013, research.md R9). Sin usuario ni contraseña: las
 * credenciales las da el rol IAM de la tarea ECS. Un error de SES (cuota, sandbox, límite de envío) se propaga
 * y el mensaje se reintenta como con SMTP.
 */
export class SesEmailSender implements EmailSender {
  private readonly client: SesClientLike;
  constructor(private readonly o: SesOptions) {
    this.client = o.client ?? new SESv2Client(o.region ? { region: o.region } : {});
  }
  async send(e: OutgoingEmail) {
    const utf8 = (Data: string) => ({ Data, Charset: 'UTF-8' });
    await this.client.send(
      new SendEmailCommand({
        FromEmailAddress: this.o.from,
        Destination: { ToAddresses: [e.to] },
        Content: {
          Simple: {
            Subject: utf8(e.subject),
            Body: { Text: utf8(e.text), ...(e.html ? { Html: utf8(e.html) } : {}) },
          },
        },
      }),
    );
  }
  close() {
    if (this.client instanceof SESv2Client) this.client.destroy();
  }
}
