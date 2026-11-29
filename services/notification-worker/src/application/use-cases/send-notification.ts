import { renderEmail } from '../../domain/templates.js';
import type { Notification } from '../../domain/notification.js';
import {
  type AppLogger,
  type Clock,
  type CourseTitles,
  type EmailSender,
  type SentLog,
  type UserContacts,
} from '../ports/index.js';

export interface SendDeps {
  contacts: UserContacts;
  titles: CourseTitles;
  sender: EmailSender;
  sentLog: SentLog;
  clock: Clock;
  logger: AppLogger;
  webUrl: string;
}

export type SendOutcome = 'sent' | 'duplicate' | 'skipped';

/**
 * Envía una notificación una sola vez (DA-004): reclama la clave, resuelve destinatario y título,
 * renderiza la plantilla en español y envía. Si algo falla libera el reclamo y relanza el error, de modo
 * que el reintento pueda enviarlo. Nunca registra correos completos ni enlaces con token (DA-009).
 */
export class SendNotificationUseCase {
  constructor(private readonly d: SendDeps) {}

  async execute(n: Notification): Promise<SendOutcome> {
    const { sentLog, clock, logger } = this.d;
    if ((await sentLog.claim(n, clock.now())) === 'duplicate') return 'duplicate';
    try {
      let to: string;
      let name: string;
      if ('email' in n.recipient) {
        ({ email: to, name } = n.recipient);
      } else {
        const contact = await this.d.contacts.get(n.recipient.userId);
        if (!contact) {
          logger.warn(
            { kind: n.kind, userId: n.recipient.userId },
            'notificación omitida: la cuenta no existe',
          );
          await sentLog.markSkipped(n.dedupeKey, clock.now());
          return 'skipped';
        }
        ({ email: to, name } = contact);
      }
      const slug = n.vars['courseSlug'];
      const courseTitle =
        slug && n.kind !== 'certificate_issued'
          ? ((await this.d.titles.get(slug)) ?? undefined)
          : undefined;
      const email = renderEmail(n, { name, courseTitle, webUrl: this.d.webUrl });
      await this.d.sender.send({ to, ...email });
      await sentLog.markSent(n.dedupeKey, clock.now());
      logger.info({ kind: n.kind, key: n.dedupeKey }, 'notificación enviada');
      return 'sent';
    } catch (err) {
      await sentLog.release(n.dedupeKey).catch(() => undefined);
      throw err;
    }
  }
}
