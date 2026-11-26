import { sessionKey, sessionsKey, type Redis } from '@eis/shared';
import type {
  ActiveSession,
  RefreshResult,
  SessionStore,
} from '../../application/ports/session-store.js';
import {
  REFRESH_REUSE_GRACE_SECONDS,
  REFRESH_TTL_SECONDS,
  SESSION_MAX_AGE_SECONDS,
} from '../../domain/session.js';
import { CREATE_SESSION, ROTATE_REFRESH } from './lua/create-session.js';

const toSession = (userId: string, sid: string, h: Record<string, string>): ActiveSession => ({
  sid,
  userId,
  ip: h['ip'] ?? '',
  country: h['country'] ? h['country'] : null,
  device: h['device'] ?? '',
  createdAt: new Date(Number(h['createdAt'])),
  refreshHash: h['refreshHash'] ?? '',
  suspicious: h['suspicious'] === '1',
});

/** Sesiones activas en Redis (ADR-013). Ninguna sesión vive en memoria de la instancia. */
export class RedisSessionStore implements SessionStore {
  constructor(private readonly redis: Redis) {}

  // `_maxActive`: el límite de 2 sesiones lo aplica el script Lua a partir de US3.
  async create(s: ActiveSession, _maxActive: number) {
    await this.redis.eval(
      CREATE_SESSION,
      2,
      sessionsKey(s.userId),
      sessionKey(s.userId, s.sid),
      s.sid,
      s.createdAt.getTime(),
      REFRESH_TTL_SECONDS,
      'userId',
      s.userId,
      'ip',
      s.ip,
      'country',
      s.country ?? '',
      'device',
      s.device,
      'createdAt',
      s.createdAt.getTime(),
      'refreshHash',
      s.refreshHash,
      'prevRefreshHash',
      '',
      'suspicious',
      s.suspicious ? '1' : '0',
    );
    return { evicted: [] as ActiveSession[] };
  }

  async exists(userId: string, sid: string) {
    return (await this.redis.exists(sessionKey(userId, sid))) === 1;
  }

  async get(userId: string, sid: string) {
    const h = await this.redis.hgetall(sessionKey(userId, sid));
    return Object.keys(h).length === 0 ? null : toSession(userId, sid, h);
  }

  async listActive(userId: string) {
    const sids = await this.redis.zrange(sessionsKey(userId), 0, -1);
    const pipe = this.redis.pipeline();
    for (const sid of sids) pipe.hgetall(sessionKey(userId, sid));
    const rows = (await pipe.exec()) ?? [];
    const out: ActiveSession[] = [];
    const stale: string[] = [];
    rows.forEach(([, h], i) => {
      const hash = h as Record<string, string>;
      if (Object.keys(hash).length === 0) stale.push(sids[i]!);
      else out.push(toSession(userId, sids[i]!, hash));
    });
    if (stale.length > 0) await this.redis.zrem(sessionsKey(userId), ...stale); // limpieza de TTL vencidos
    return out;
  }

  async revoke(userId: string, sid: string) {
    const res = await this.redis
      .pipeline()
      .del(sessionKey(userId, sid))
      .zrem(sessionsKey(userId), sid)
      .exec();
    return Number(res?.[0]?.[1] ?? 0) > 0;
  }

  async revokeAll(userId: string) {
    const sids = await this.redis.zrange(sessionsKey(userId), 0, -1);
    const pipe = this.redis.pipeline();
    for (const sid of sids) pipe.del(sessionKey(userId, sid));
    pipe.del(sessionsKey(userId));
    await pipe.exec();
    return sids;
  }

  async rotateRefresh(
    userId: string,
    sid: string,
    currentHash: string,
    newHash: string,
    now: Date,
  ): Promise<RefreshResult> {
    return (await this.redis.eval(
      ROTATE_REFRESH,
      2,
      sessionKey(userId, sid),
      sessionsKey(userId),
      currentHash,
      newHash,
      now.getTime(),
      REFRESH_TTL_SECONDS,
      SESSION_MAX_AGE_SECONDS,
      sid,
      REFRESH_REUSE_GRACE_SECONDS,
    )) as RefreshResult;
  }

  async markSuspicious(userId: string, sid: string) {
    if (await this.exists(userId, sid))
      await this.redis.hset(sessionKey(userId, sid), 'suspicious', '1');
  }
}
