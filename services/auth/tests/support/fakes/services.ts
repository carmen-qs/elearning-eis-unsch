import { createHash, randomBytes } from 'node:crypto';
import type { EmailMessage, EmailSender } from '../../../src/application/ports/email-sender.js';
import type { GeoLocator } from '../../../src/application/ports/geo-locator.js';
import type { PasswordHasher } from '../../../src/application/ports/password-hasher.js';
import type {
  AccessClaims,
  Jwks,
  TokenService,
} from '../../../src/application/ports/token-service.js';
import type {
  LoginThrottle,
  ThrottleKey,
  ThrottleStatus,
} from '../../../src/application/ports/login-throttle.js';
import type {
  ActiveSession,
  RefreshResult,
  SessionStore,
} from '../../../src/application/ports/session-store.js';
import type { Clock } from '../../../src/application/ports/clock.js';
import { REFRESH_REUSE_GRACE_SECONDS } from '../../../src/domain/session.js';
import type { OpaqueTokens } from '../../../src/application/ports/opaque-tokens.js';
import type { ResendLimiter } from '../../../src/application/ports/resend-limiter.js';

export class FakeEmailSender implements EmailSender {
  readonly sent: EmailMessage[] = [];
  failNext = false;
  async send(message: EmailMessage) {
    if (this.failNext) {
      this.failNext = false;
      throw new Error('fallo simulado del servicio de correo');
    }
    this.sent.push(message);
  }
}

export class FakeGeoLocator implements GeoLocator {
  constructor(private readonly byIp: Record<string, string | null> = {}) {}
  country(ip: string) {
    return this.byIp[ip] ?? null;
  }
}

export class FakePasswordHasher implements PasswordHasher {
  async hash(password: string) {
    return `hash:${password}`;
  }
  async verify(hash: string, password: string) {
    return hash === `hash:${password}`;
  }
}

export class FakeTokenService implements TokenService {
  async signAccess(claims: AccessClaims) {
    const name = Buffer.from(claims.name).toString('base64url');
    return {
      token: `jwt.${claims.sub}.${claims.sid}.${claims.role}.${claims.ev}.${name}`,
      expiresIn: 900,
    };
  }
  async jwks(): Promise<Jwks> {
    return { keys: [] };
  }
}

export class FakeOpaqueTokens implements OpaqueTokens {
  generate() {
    const token = randomBytes(32).toString('base64url');
    return { token, hash: this.hash(token) };
  }
  hash(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }
}

export class FakeResendLimiter implements ResendLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();
  constructor(
    private readonly clock: Clock,
    private readonly max = 3,
    private readonly windowMs = 3_600_000,
  ) {}
  async hit(key: string) {
    const now = this.clock.now().getTime();
    let e = this.hits.get(key);
    if (!e || e.resetAt <= now) e = { count: 0, resetAt: now + this.windowMs };
    e.count += 1;
    this.hits.set(key, e);
    return e.count <= this.max
      ? { allowed: true as const }
      : { allowed: false as const, retryAfterSeconds: Math.ceil((e.resetAt - now) / 1000) };
  }
}

export class FakeLoginThrottle implements LoginThrottle {
  private readonly fails = new Map<string, number[]>();
  private readonly locks = new Map<string, number>();
  constructor(
    private readonly clock: Clock,
    private readonly max = 5,
    private readonly windowMs = 60_000,
    private readonly lockMs = 900_000,
  ) {}

  private status(keys: string[]): ThrottleStatus {
    const now = this.clock.now().getTime();
    const until = Math.max(0, ...keys.map((k) => this.locks.get(k) ?? 0));
    return until > now
      ? { blocked: true, retryAfterSeconds: Math.ceil((until - now) / 1000) }
      : { blocked: false };
  }
  private ids(k: ThrottleKey) {
    return [`ip:${k.ip}`, `acct:${k.accountKey}`];
  }
  async check(key: ThrottleKey) {
    return this.status(this.ids(key));
  }
  async recordFailure(key: ThrottleKey) {
    const now = this.clock.now().getTime();
    for (const id of this.ids(key)) {
      const recent = (this.fails.get(id) ?? []).filter((t) => now - t < this.windowMs);
      recent.push(now);
      this.fails.set(id, recent);
      if (recent.length >= this.max) this.locks.set(id, now + this.lockMs);
    }
    return this.status(this.ids(key));
  }
  async recordSuccess(key: ThrottleKey) {
    this.fails.delete(`acct:${key.accountKey}`);
  }
}

export class FakeSessionStore implements SessionStore {
  private readonly sessions = new Map<
    string,
    ActiveSession & { prevRefreshHash?: string; rotatedAt?: number }
  >();
  readonly evictedSids = new Set<string>();
  private k = (u: string, s: string) => `${u}:${s}`;

  async create(session: ActiveSession, maxActive: number) {
    this.sessions.set(this.k(session.userId, session.sid), { ...session });
    const mine = [...this.sessions.values()]
      .filter((s) => s.userId === session.userId)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    const evicted = mine.slice(0, Math.max(0, mine.length - maxActive));
    for (const e of evicted) {
      this.sessions.delete(this.k(e.userId, e.sid));
      this.evictedSids.add(e.sid);
    }
    return { evicted };
  }
  async exists(userId: string, sid: string) {
    return this.sessions.has(this.k(userId, sid));
  }
  async wasEvicted(_userId: string, sid: string) {
    return this.evictedSids.has(sid);
  }
  async get(userId: string, sid: string) {
    return this.sessions.get(this.k(userId, sid)) ?? null;
  }
  async listActive(userId: string) {
    return [...this.sessions.values()].filter((s) => s.userId === userId);
  }
  async revoke(userId: string, sid: string) {
    return this.sessions.delete(this.k(userId, sid));
  }
  async revokeAll(userId: string) {
    const sids = (await this.listActive(userId)).map((s) => s.sid);
    for (const sid of sids) this.sessions.delete(this.k(userId, sid));
    return sids;
  }
  async rotateRefresh(
    userId: string,
    sid: string,
    currentHash: string,
    newHash: string,
    now: Date,
  ): Promise<RefreshResult> {
    const s = this.sessions.get(this.k(userId, sid));
    if (!s) return 'missing';
    if (s.refreshHash === currentHash) {
      s.prevRefreshHash = currentHash;
      s.refreshHash = newHash;
      s.rotatedAt = now.getTime();
      return 'ok';
    }
    if (s.prevRefreshHash === currentHash) {
      // Ventana de gracia: rotaciones concurrentes legítimas (varias pestañas) no son robo.
      const withinGrace = now.getTime() - (s.rotatedAt ?? 0) <= REFRESH_REUSE_GRACE_SECONDS * 1000;
      return withinGrace ? 'grace' : 'reused';
    }
    return 'missing';
  }
  async markSuspicious(userId: string, sid: string) {
    const s = this.sessions.get(this.k(userId, sid));
    if (s) s.suspicious = true;
  }
}
