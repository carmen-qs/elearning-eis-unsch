import type { Redis } from '@eis/shared';
import type { EmailMessage, EmailSender } from '../../application/ports/email-sender.js';

export const EMAIL_STREAM = 'notifications:email';

/** Publica el evento de correo en Redis Streams; lo consumirá `notification-worker`. */
export class RedisStreamEmailSender implements EmailSender {
  constructor(private readonly redis: Redis) {}

  async send(m: EmailMessage): Promise<void> {
    // Campos opcionales al final, solo si vienen (spec 017).
    const extra: string[] = [];
    if (m.inviterName) extra.push('inviterName', m.inviterName);
    if (m.reason) extra.push('reason', m.reason);
    await this.redis.xadd(
      EMAIL_STREAM,
      'MAXLEN',
      '~',
      10_000,
      '*',
      'type',
      m.type,
      'to',
      m.to,
      'name',
      m.name,
      'link',
      m.link,
      'expiresAt',
      m.expiresAt ? m.expiresAt.toISOString() : '',
      'requestId',
      m.requestId,
      'locale',
      m.locale,
      ...extra,
    );
  }
}
