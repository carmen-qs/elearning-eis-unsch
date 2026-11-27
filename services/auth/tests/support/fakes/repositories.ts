import { randomUUID } from 'node:crypto';
import { DomainError } from '../../../src/domain/errors.js';
import type { Role } from '../../../src/domain/role.js';
import type {
  NewUser,
  UserRecord,
  UserRepository,
} from '../../../src/application/ports/user-repository.js';
import type {
  EmailTokenRecord,
  EmailTokenRepository,
  EmailTokenType,
  NewEmailToken,
} from '../../../src/application/ports/email-token-repository.js';
import type {
  Page,
  SessionEndReason,
  SessionHistoryRecord,
  SessionHistoryRepository,
} from '../../../src/application/ports/session-history-repository.js';
import type { AuditLog, SecurityEventInput } from '../../../src/application/ports/audit-log.js';
import type {
  SecurityEventFilter,
  SecurityEventRecord,
  SecurityEventRepository,
} from '../../../src/application/ports/security-event-repository.js';
import type { RoleChangeRepository } from '../../../src/application/ports/role-change-repository.js';
import type { Clock } from '../../../src/application/ports/clock.js';

export class FakeUserRepository implements UserRepository {
  readonly users = new Map<string, UserRecord>();
  constructor(private readonly clock: Clock) {}

  async findByEmail(email: string) {
    return [...this.users.values()].find((u) => u.email === email) ?? null;
  }
  async findById(id: string) {
    return this.users.get(id) ?? null;
  }
  async create(user: NewUser) {
    if (await this.findByEmail(user.email))
      throw new DomainError('EMAIL_IN_USE', 'El correo ya está en uso');
    const rec: UserRecord = {
      id: randomUUID(),
      name: user.name,
      email: user.email,
      passwordHash: user.passwordHash,
      role: user.role,
      emailVerifiedAt: user.emailVerifiedAt ?? null,
      createdAt: this.clock.now(),
    };
    this.users.set(rec.id, rec);
    return rec;
  }
  async markEmailVerified(id: string, at: Date) {
    const u = this.users.get(id);
    if (u) u.emailVerifiedAt = at;
  }
  async updatePassword(id: string, passwordHash: string) {
    const u = this.users.get(id);
    if (u) u.passwordHash = passwordHash;
  }
  async updateRole(id: string, role: Role) {
    const u = this.users.get(id);
    if (!u) throw new DomainError('NOT_FOUND', 'Cuenta no encontrada');
    u.role = role;
    return u;
  }
  async hasDirector() {
    return [...this.users.values()].some((u) => u.role === 'director');
  }
}

export class FakeEmailTokenRepository implements EmailTokenRepository {
  readonly tokens: EmailTokenRecord[] = [];
  constructor(private readonly clock: Clock) {}

  async create(token: NewEmailToken) {
    const rec: EmailTokenRecord = {
      id: randomUUID(),
      ...token,
      usedAt: null,
      createdAt: this.clock.now(),
    };
    this.tokens.push(rec);
    return rec;
  }
  async findByHash(tokenHash: string, type: EmailTokenType) {
    return this.tokens.find((t) => t.tokenHash === tokenHash && t.type === type) ?? null;
  }
  async consume(id: string, at: Date) {
    const t = this.tokens.find((x) => x.id === id);
    if (!t || t.usedAt) return false;
    t.usedAt = at;
    return true;
  }
  async invalidateAll(userId: string, type: EmailTokenType, at: Date) {
    for (const t of this.tokens)
      if (t.userId === userId && t.type === type && !t.usedAt) t.usedAt = at;
  }
}

export class FakeSessionHistoryRepository implements SessionHistoryRepository {
  readonly records = new Map<string, SessionHistoryRecord>();

  async open(
    r: Omit<SessionHistoryRecord, 'endedAt' | 'endReason' | 'suspicious' | 'suspiciousAt'>,
  ) {
    this.records.set(r.id, {
      ...r,
      endedAt: null,
      endReason: null,
      suspicious: false,
      suspiciousAt: null,
    });
  }
  async close(ids: string[], reason: SessionEndReason, at: Date) {
    for (const id of ids) {
      const r = this.records.get(id);
      if (r && !r.endedAt) Object.assign(r, { endedAt: at, endReason: reason });
    }
  }
  async findOpenByUser(userId: string) {
    return [...this.records.values()].filter((r) => r.userId === userId && !r.endedAt);
  }
  async markSuspicious(ids: string[], at: Date) {
    for (const id of ids) {
      const r = this.records.get(id);
      if (r) Object.assign(r, { suspicious: true, suspiciousAt: at });
    }
  }
  async listByUser(
    userId: string,
    opts: { limit: number; cursor?: string },
  ): Promise<Page<SessionHistoryRecord>> {
    const all = [...this.records.values()]
      .filter((r) => r.userId === userId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const start = opts.cursor ? Number(opts.cursor) : 0;
    const items = all.slice(start, start + opts.limit);
    const next = start + opts.limit;
    return { items, nextCursor: next < all.length ? String(next) : null };
  }
}

export class FakeAuditLog implements AuditLog, SecurityEventRepository {
  readonly events: SecurityEventRecord[] = [];
  constructor(private readonly clock: Clock) {}

  async record(event: SecurityEventInput) {
    this.events.push({ ...event, id: randomUUID(), createdAt: this.clock.now() });
  }
  ofType(type: SecurityEventInput['type']) {
    return this.events.filter((e) => e.type === type);
  }
  async list(
    filter: SecurityEventFilter,
    opts: { limit: number; cursor?: string },
  ): Promise<Page<SecurityEventRecord>> {
    const all = this.events
      .filter(
        (e) =>
          (!filter.userId || e.userId === filter.userId) &&
          (!filter.type || e.type === filter.type) &&
          (!filter.from || e.createdAt >= filter.from) &&
          (!filter.to || e.createdAt <= filter.to),
      )
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const start = opts.cursor ? Number(opts.cursor) : 0;
    const items = all.slice(start, start + opts.limit);
    const next = start + opts.limit;
    return { items, nextCursor: next < all.length ? String(next) : null };
  }
}

export class FakeRoleChangeRepository implements RoleChangeRepository {
  readonly changes: Array<{
    targetUserId: string;
    changedBy: string;
    fromRole: Role;
    toRole: Role;
    createdAt: Date;
  }> = [];
  constructor(
    private readonly users: FakeUserRepository,
    private readonly clock: Clock,
  ) {}
  async change(input: { targetUserId: string; changedBy: string; toRole: Role }) {
    const u = this.users.users.get(input.targetUserId);
    if (!u) throw new DomainError('NOT_FOUND', 'Cuenta no encontrada');
    this.changes.push({
      targetUserId: u.id,
      changedBy: input.changedBy,
      fromRole: u.role,
      toRole: input.toRole,
      createdAt: this.clock.now(),
    });
    u.role = input.toRole;
    return u;
  }
}
