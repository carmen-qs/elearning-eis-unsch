import { SendNotificationUseCase } from './send-notification.js';
import type { AppLogger, Clock, ExpirationStore } from '../ports/index.js';

export const DAY_MS = 86_400_000;

/** DA-006: avisa una sola vez a quien le quedan 3 días o menos de acceso gratuito. */
export class SendExpiryNoticesUseCase {
  constructor(
    private readonly d: {
      expirations: ExpirationStore;
      send: SendNotificationUseCase;
      clock: Clock;
      logger: AppLogger;
      noticeDays: number;
    },
  ) {}

  async execute(limit = 50): Promise<{ sent: number; failed: number }> {
    const now = this.d.clock.now();
    const due = await this.d.expirations.claimDue(now, this.d.noticeDays * DAY_MS, limit);
    let sent = 0;
    let failed = 0;
    for (const e of due) {
      try {
        const r = await this.d.send.execute({
          dedupeKey: `expiring:${e.enrollmentId}`,
          kind: 'free_access_expiring',
          recipient: { userId: e.userId },
          vars: { courseSlug: e.courseSlug, expiresAt: e.expiresAt.toISOString() },
        });
        if (r === 'sent') sent++;
      } catch (err) {
        failed++;
        this.d.logger.warn(
          { enrollmentId: e.enrollmentId, err: String(err) },
          'aviso de cierre: se reintentará',
        );
        await this.d.expirations.unclaim(e.enrollmentId).catch(() => undefined);
      }
    }
    return { sent, failed };
  }
}
