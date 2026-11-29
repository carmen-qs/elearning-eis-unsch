import type {
  AttemptCounter,
  ClaimResult,
  Clock,
  CourseTitles,
  DeadLetter,
  ExpirationRow,
  ExpirationStore,
  SentLog,
  UserContacts,
} from '../../src/application/ports/index.js';
import { DirectoryUnavailableError } from '../../src/application/ports/index.js';
import type { Notification } from '../../src/domain/notification.js';
import { ProcessMessageUseCase } from '../../src/application/use-cases/process-message.js';
import { SendNotificationUseCase } from '../../src/application/use-cases/send-notification.js';
import { SendExpiryNoticesUseCase } from '../../src/application/use-cases/expiry-notices.js';
import { FakeEmailSender } from '../../src/infrastructure/mail/email-senders.js';

export class FakeClock implements Clock {
  constructor(public current = new Date('2026-12-01T12:00:00Z')) {}
  now() {
    return new Date(this.current);
  }
}
export const logs: Array<{ level: string; obj: object; msg?: string }> = [];
export const testLogger = {
  info: (obj: object, msg?: string) =>
    void logs.push({ level: 'info', obj, ...(msg ? { msg } : {}) }),
  warn: (obj: object, msg?: string) =>
    void logs.push({ level: 'warn', obj, ...(msg ? { msg } : {}) }),
  error: (obj: object, msg?: string) =>
    void logs.push({ level: 'error', obj, ...(msg ? { msg } : {}) }),
};

export class MemorySentLog implements SentLog {
  rows = new Map<string, { status: string; claimedAt: Date }>();
  async claim(n: Notification, now: Date): Promise<ClaimResult> {
    const cur = this.rows.get(n.dedupeKey);
    if (cur && !(cur.status === 'SENDING' && now.getTime() - cur.claimedAt.getTime() > 300_000))
      return 'duplicate';
    this.rows.set(n.dedupeKey, { status: 'SENDING', claimedAt: now });
    return 'claimed';
  }
  async markSent(key: string) {
    this.rows.get(key)!.status = 'SENT';
  }
  async markSkipped(key: string) {
    this.rows.get(key)!.status = 'SKIPPED';
  }
  async release(key: string) {
    if (this.rows.get(key)?.status === 'SENDING') this.rows.delete(key);
  }
}

export class MemoryContacts implements UserContacts {
  map = new Map<string, { name: string; email: string }>();
  down = false;
  async get(userId: string) {
    if (this.down) throw new DirectoryUnavailableError('auth');
    return this.map.get(userId) ?? null;
  }
}
export class MemoryTitles implements CourseTitles {
  map = new Map<string, string>();
  async get(slug: string) {
    return this.map.get(slug) ?? null;
  }
}

export class MemoryExpirations implements ExpirationStore {
  rows = new Map<string, ExpirationRow & { notified: boolean }>();
  async register(r: ExpirationRow) {
    if (!this.rows.has(r.enrollmentId)) this.rows.set(r.enrollmentId, { ...r, notified: false });
  }
  async claimDue(now: Date, withinMs: number, limit: number) {
    const out = [...this.rows.values()]
      .filter(
        (r) =>
          !r.notified && r.expiresAt > now && r.expiresAt.getTime() <= now.getTime() + withinMs,
      )
      .slice(0, limit);
    for (const r of out) r.notified = true;
    return out;
  }
  async unclaim(id: string) {
    const r = this.rows.get(id);
    if (r) r.notified = false;
  }
}

export class MemoryAttempts implements AttemptCounter {
  counts = new Map<string, number>();
  async fail(stream: string, id: string) {
    const k = `${stream}:${id}`;
    this.counts.set(k, (this.counts.get(k) ?? 0) + 1);
    return this.counts.get(k)!;
  }
  async clear(stream: string, id: string) {
    this.counts.delete(`${stream}:${id}`);
  }
}
export class MemoryDead implements DeadLetter {
  entries: Array<Record<string, unknown>> = [];
  async push(e: Record<string, unknown>) {
    this.entries.push(e);
  }
}

export function setup() {
  const clock = new FakeClock();
  const sender = new FakeEmailSender();
  const sentLog = new MemorySentLog();
  const contacts = new MemoryContacts();
  const titles = new MemoryTitles();
  const expirations = new MemoryExpirations();
  const attempts = new MemoryAttempts();
  const dead = new MemoryDead();
  const send = new SendNotificationUseCase({
    contacts,
    titles,
    sender,
    sentLog,
    clock,
    logger: testLogger,
    webUrl: 'https://eis.test',
  });
  const process = new ProcessMessageUseCase({
    send,
    expirations,
    attempts,
    dead,
    clock,
    logger: testLogger,
    maxAttempts: 3,
  });
  const expiry = new SendExpiryNoticesUseCase({
    expirations,
    send,
    clock,
    logger: testLogger,
    noticeDays: 3,
  });
  return {
    clock,
    sender,
    sentLog,
    contacts,
    titles,
    expirations,
    attempts,
    dead,
    send,
    process,
    expiry,
  };
}
