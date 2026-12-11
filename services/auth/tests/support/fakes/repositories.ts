import type {
  AcceptAs,
  NewTeacherInvitation,
  TeacherInvitationRecord,
  TeacherInvitationRepository,
} from '../../../src/application/ports/teacher-invitation-repository.js';
import type {
  ActiveCourse,
  CatalogTeacherCourses,
} from '../../../src/application/ports/catalog-teacher-courses.js';
import type {
  ApplicationWithUser,
  TeacherApplicationRecord,
  TeacherApplicationRepository,
} from '../../../src/application/ports/teacher-application-repository.js';
import type {
  ApplicationFields,
  ApplicationStatus,
} from '../../../src/domain/teacher-application.js';
import type { RoleChangeSource } from '../../../src/application/ports/role-change-repository.js';
import { effectiveStatus, type InvitationStatus } from '../../../src/domain/teacher-invitation.js';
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
  async listTeachers(filter: { q?: string }, opts: { limit: number; cursor?: string }) {
    const q = filter.q?.toLowerCase();
    const all = [...this.users.values()]
      .filter((u) => u.role === 'teacher')
      .filter((u) => !q || u.name.toLowerCase().includes(q) || u.email.includes(q))
      .sort((a, b) => a.name.localeCompare(b.name));
    const start = opts.cursor ? Number(opts.cursor) : 0;
    const next = start + opts.limit;
    return {
      items: all
        .slice(start, next)
        .map((u) => ({ id: u.id, name: u.name, email: u.email, since: u.createdAt })),
      nextCursor: next < all.length ? String(next) : null,
    };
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
          (!filter.types || filter.types.includes(e.type)) &&
          (!filter.involving ||
            e.userId === filter.involving ||
            (e.metadata as { actorId?: string } | undefined)?.actorId === filter.involving) &&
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
    source: RoleChangeSource;
    createdAt: Date;
  }> = [];
  constructor(
    private readonly users: FakeUserRepository,
    private readonly clock: Clock,
  ) {}
  async change(input: {
    targetUserId: string;
    changedBy: string;
    toRole: Role;
    source?: RoleChangeSource;
  }) {
    const u = this.users.users.get(input.targetUserId);
    if (!u) throw new DomainError('NOT_FOUND', 'Cuenta no encontrada');
    this.changes.push({
      targetUserId: u.id,
      changedBy: input.changedBy,
      fromRole: u.role,
      toRole: input.toRole,
      source: input.source ?? 'manual',
      createdAt: this.clock.now(),
    });
    u.role = input.toRole;
    return u;
  }
}

/** Spec 017: invitaciones en memoria, con el mismo consumo atómico que el adaptador Prisma. */
export class FakeTeacherInvitationRepository implements TeacherInvitationRepository {
  readonly rows = new Map<string, TeacherInvitationRecord>();
  /** Cuentas con una postulación pendiente (US1); aceptar la cierra. */
  readonly pendingApplications = new Set<string>();
  readonly closedApplications: Array<{ userId: string; status: string }> = [];
  constructor(
    private readonly users: FakeUserRepository,
    private readonly roleChanges: FakeRoleChangeRepository,
  ) {}
  async create(i: NewTeacherInvitation) {
    const dup = [...this.rows.values()].some((r) => r.email === i.email && r.status === 'pending');
    if (dup)
      throw new DomainError(
        'INVITATION_PENDING',
        'Ya hay una invitación pendiente para ese correo',
      );
    const rec: TeacherInvitationRecord = {
      id: randomUUID(),
      email: i.email,
      name: i.name,
      tokenHash: i.tokenHash,
      status: 'pending',
      expiresAt: i.expiresAt,
      invitedBy: i.invitedBy,
      resendCount: 0,
      lastSentAt: i.now,
      acceptedUserId: null,
      acceptedAt: null,
      revokedAt: null,
      createdAt: i.now,
    };
    this.rows.set(rec.id, rec);
    return { ...rec };
  }
  async findById(id: string) {
    const r = this.rows.get(id);
    return r ? { ...r } : null;
  }
  async findByTokenHash(h: string) {
    const r = [...this.rows.values()].find((x) => x.tokenHash === h);
    return r ? { ...r } : null;
  }
  async list(
    filter: { status?: InvitationStatus; now: Date },
    opts: { limit: number; cursor?: string },
  ) {
    const all = [...this.rows.values()]
      .filter((r) => !filter.status || effectiveStatus(r, filter.now) === filter.status)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const start = opts.cursor ? Number(opts.cursor) : 0;
    const next = start + opts.limit;
    return {
      items: all.slice(start, next).map((r) => ({ ...r })),
      nextCursor: next < all.length ? String(next) : null,
    };
  }
  async renew(id: string, tokenHash: string, expiresAt: Date, now: Date) {
    const r = this.rows.get(id);
    if (!r || (r.status !== 'pending' && r.status !== 'expired')) return null;
    Object.assign(r, { tokenHash, expiresAt, status: 'pending', lastSentAt: now });
    r.resendCount += 1;
    return { ...r };
  }
  async revoke(id: string, now: Date) {
    const r = this.rows.get(id);
    if (!r || r.status !== 'pending' || r.expiresAt <= now) return null;
    Object.assign(r, { status: 'revoked', revokedAt: now });
    return { ...r };
  }
  async accept(inv: TeacherInvitationRecord, as: AcceptAs, now: Date) {
    const r = this.rows.get(inv.id);
    // Igual que `UPDATE … WHERE status='pending' AND expires_at > now`: solo una petición gana.
    if (!r || r.status !== 'pending' || r.expiresAt <= now) return null;
    r.status = 'accepted';
    let user: UserRecord;
    if ('newUser' in as) {
      user = await this.users.create(as.newUser);
      this.roleChanges.changes.push({
        targetUserId: user.id,
        changedBy: r.invitedBy,
        fromRole: 'student',
        toRole: 'teacher',
        source: 'invitation',
        createdAt: now,
      });
    } else {
      const u = this.users.users.get(as.userId)!;
      user =
        u.role === 'teacher'
          ? u
          : await this.roleChanges.change({
              targetUserId: u.id,
              changedBy: r.invitedBy,
              toRole: 'teacher',
              source: 'invitation',
            });
    }
    Object.assign(r, { acceptedUserId: user.id, acceptedAt: now });
    if (this.pendingApplications.delete(user.id)) {
      this.closedApplications.push({ userId: user.id, status: 'approved_by_invitation' });
    }
    return user;
  }
  async expireDue(now: Date) {
    const out: TeacherInvitationRecord[] = [];
    for (const r of this.rows.values()) {
      if (r.status === 'pending' && r.expiresAt <= now) {
        r.status = 'expired';
        out.push({ ...r });
      }
    }
    return out;
  }
}

/** Spec 017: cursos activos por docente; `down` simula el catálogo caído. */
export class FakeCatalogTeacherCourses implements CatalogTeacherCourses {
  readonly courses = new Map<string, ActiveCourse[]>();
  down = false;
  async activeCourses(teacherId: string) {
    if (this.down) throw new DomainError('CATALOG_UNAVAILABLE', 'El catálogo no responde');
    return this.courses.get(teacherId) ?? [];
  }
}

/** Spec 017 (US1): postulaciones en memoria, con la misma regla «una pendiente» y decisión única. */
export class FakeTeacherApplicationRepository implements TeacherApplicationRepository {
  readonly rows = new Map<string, TeacherApplicationRecord>();
  constructor(
    private readonly users: FakeUserRepository,
    private readonly roleChanges: FakeRoleChangeRepository,
  ) {}
  async create(userId: string, f: ApplicationFields, now: Date) {
    if ([...this.rows.values()].some((r) => r.userId === userId && r.status === 'pending'))
      throw new DomainError('APPLICATION_PENDING', 'Ya tienes una solicitud pendiente de revisión');
    const rec: TeacherApplicationRecord = {
      id: randomUUID(),
      userId,
      ...f,
      status: 'pending',
      rejectionReason: null,
      decidedBy: null,
      decidedAt: null,
      createdAt: now,
    };
    this.rows.set(rec.id, rec);
    return { ...rec };
  }
  async findById(id: string) {
    const r = this.rows.get(id);
    return r ? { ...r } : null;
  }
  async latestForUser(userId: string) {
    const r = [...this.rows.values()]
      .filter((x) => x.userId === userId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
    return r ? { ...r } : null;
  }
  async list(filter: { status: ApplicationStatus }, opts: { limit: number; cursor?: string }) {
    const all = [...this.rows.values()]
      .filter((r) => r.status === filter.status)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    const start = opts.cursor ? Number(opts.cursor) : 0;
    const next = start + opts.limit;
    const items: ApplicationWithUser[] = all.slice(start, next).map((r) => {
      const u = this.users.users.get(r.userId)!;
      return { ...r, user: { id: u.id, name: u.name, email: u.email } };
    });
    return { items, nextCursor: next < all.length ? String(next) : null };
  }
  async approve(id: string, decidedBy: string, now: Date) {
    const r = this.rows.get(id);
    if (!r || r.status !== 'pending') return null;
    Object.assign(r, { status: 'approved', decidedBy, decidedAt: now });
    const u = this.users.users.get(r.userId)!;
    const user =
      u.role === 'teacher'
        ? u
        : await this.roleChanges.change({
            targetUserId: u.id,
            changedBy: decidedBy,
            toRole: 'teacher',
            source: 'application',
          });
    return { application: { ...r }, user };
  }
  async reject(id: string, reason: string, decidedBy: string, now: Date) {
    const r = this.rows.get(id);
    if (!r || r.status !== 'pending') return null;
    Object.assign(r, { status: 'rejected', rejectionReason: reason, decidedBy, decidedAt: now });
    return { ...r };
  }
}
