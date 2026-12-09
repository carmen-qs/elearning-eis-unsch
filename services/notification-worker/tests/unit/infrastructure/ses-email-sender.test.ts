import { SendEmailCommand } from '@aws-sdk/client-sesv2';
import { describe, expect, it } from 'vitest';
import { SesEmailSender } from '../../../src/infrastructure/mail/ses-email-sender.js';

/** Adaptador SES (spec 013, research.md R9) con un cliente SESv2 falso: nunca llama a AWS. */
class FakeSesClient {
  commands: SendEmailCommand[] = [];
  failWith: Error | undefined;
  async send(command: SendEmailCommand) {
    if (this.failWith) throw this.failWith;
    this.commands.push(command);
    return { MessageId: 'msg-1' };
  }
}

const correo = {
  to: 'ana@example.com',
  subject: 'Tu matrícula está confirmada',
  text: 'Hola Ana, ya puedes empezar el curso «Algoritmos».',
  html: '<p>Hola Ana, ya puedes empezar el curso «Algoritmos».</p>',
};

describe('SesEmailSender', () => {
  it('envía remitente, destinatario, asunto y cuerpos en UTF-8', async () => {
    const client = new FakeSesClient();
    const sender = new SesEmailSender({
      client,
      from: 'EIS UNSCH <no-responder@kawsayyuyay.site>',
    });
    await sender.send(correo);
    expect(client.commands).toHaveLength(1);
    const input = client.commands[0]!.input;
    expect(input.FromEmailAddress).toBe('EIS UNSCH <no-responder@kawsayyuyay.site>');
    expect(input.Destination?.ToAddresses).toEqual(['ana@example.com']);
    const simple = input.Content?.Simple;
    expect(simple?.Subject).toEqual({ Data: correo.subject, Charset: 'UTF-8' });
    expect(simple?.Body?.Text).toEqual({ Data: correo.text, Charset: 'UTF-8' });
    expect(simple?.Body?.Html).toEqual({ Data: correo.html, Charset: 'UTF-8' });
  });

  it('un error de SES se propaga para que el mensaje se reintente', async () => {
    const client = new FakeSesClient();
    client.failWith = Object.assign(new Error('Throttling'), { name: 'TooManyRequestsException' });
    const sender = new SesEmailSender({ client, from: 'no-responder@kawsayyuyay.site' });
    await expect(sender.send(correo)).rejects.toThrow('Throttling');
  });
});
