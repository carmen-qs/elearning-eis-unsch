import type {
  ClaimResult,
  ExpirationRow,
  ExpirationStore,
  SentLog,
} from '../../application/ports/index.js';
import type { Notification } from '../../domain/notification.js';
import type { NotificationPrismaClient } from './client.js';

/** Un envío "a medias" (el proceso murió) se puede reclamar de nuevo pasado este tiempo. */
const STALE_CLAIM_MS = 5 * 60_000;

export class PrismaSentLog implements SentLog {
  constructor(private readonly db: NotificationPrismaClient) {}

  async claim(n: Notification, now: Date): Promise<ClaimResult> {
    const userId = 'userId' in n.recipient ? n.recipient.userId : null;
    const stale = new Date(now.getTime() - STALE_CLAIM_MS);
    // Inserta, o toma el reclamo solo si quedó "SENDING" y es viejo. Una sola sentencia: sin carreras.
    const rows = await this.db.$queryRaw<Array<{ dedupe_key: string }>>`
      INSERT INTO notification.sent (dedupe_key, kind, user_id, status, claimed_at)
      VALUES (${n.dedupeKey}, ${n.kind}, ${userId}::uuid, 'SENDING', ${now}::timestamptz)
      ON CONFLICT (dedupe_key) DO UPDATE SET claimed_at = EXCLUDED.claimed_at
        WHERE notification.sent.status = 'SENDING' AND notification.sent.claimed_at < ${stale}::timestamptz
      RETURNING dedupe_key`;
    return rows.length === 1 ? 'claimed' : 'duplicate';
  }
  async markSent(key: string, now: Date) {
    await this.db
      .$executeRaw`UPDATE notification.sent SET status = 'SENT', sent_at = ${now}::timestamptz WHERE dedupe_key = ${key}`;
  }
  async markSkipped(key: string, now: Date) {
    await this.db
      .$executeRaw`UPDATE notification.sent SET status = 'SKIPPED', sent_at = ${now}::timestamptz WHERE dedupe_key = ${key}`;
  }
  async release(key: string) {
    await this.db
      .$executeRaw`DELETE FROM notification.sent WHERE dedupe_key = ${key} AND status = 'SENDING'`;
  }
}

export class PrismaExpirationStore implements ExpirationStore {
  constructor(private readonly db: NotificationPrismaClient) {}

  async register(r: ExpirationRow) {
    // El primer registro manda: reenviar el mismo evento no revive un aviso ya enviado.
    await this.db.$executeRaw`
      INSERT INTO notification.expirations (enrollment_id, user_id, course_id, course_slug, expires_at)
      VALUES (${r.enrollmentId}::uuid, ${r.userId}::uuid, ${r.courseId}::uuid, ${r.courseSlug}, ${r.expiresAt}::timestamptz)
      ON CONFLICT (enrollment_id) DO NOTHING`;
  }

  async claimDue(now: Date, withinMs: number, limit: number): Promise<ExpirationRow[]> {
    const until = new Date(now.getTime() + withinMs);
    const rows = await this.db.$queryRaw<
      Array<{
        enrollment_id: string;
        user_id: string;
        course_id: string;
        course_slug: string;
        expires_at: Date;
      }>
    >`
      UPDATE notification.expirations SET notified_at = ${now}::timestamptz
       WHERE enrollment_id IN (
         SELECT enrollment_id FROM notification.expirations
          WHERE notified_at IS NULL AND expires_at > ${now}::timestamptz AND expires_at <= ${until}::timestamptz
          ORDER BY expires_at LIMIT ${limit} FOR UPDATE SKIP LOCKED)
      RETURNING enrollment_id, user_id, course_id, course_slug, expires_at`;
    return rows.map((r) => ({
      enrollmentId: r.enrollment_id,
      userId: r.user_id,
      courseId: r.course_id,
      courseSlug: r.course_slug,
      expiresAt: r.expires_at,
    }));
  }

  async unclaim(enrollmentId: string) {
    await this.db
      .$executeRaw`UPDATE notification.expirations SET notified_at = NULL WHERE enrollment_id = ${enrollmentId}::uuid`;
  }
}
