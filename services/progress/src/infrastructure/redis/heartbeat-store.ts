import type { Redis } from '@eis/shared';
import type { DirtyEntry, Heartbeat, HeartbeatStore } from '../../application/ports/index.js';

export const DIRTY_KEY = 'progress:dirty';
export const hbKey = (userId: string, lessonId: string) => `progress:hb:${userId}:${lessonId}`;
const THROTTLE_SECONDS = 5;
const HASH_TTL_SECONDS = 3600;

/** Latido: escribe la posición, marca la clase como sucia y aplica el límite de 1 cada 5 s (atómico). */
const RECORD = `
if ARGV[2] == '0' then
  if not redis.call('SET', KEYS[3], '1', 'EX', ${THROTTLE_SECONDS}, 'NX') then return 0 end
else
  redis.call('SET', KEYS[3], '1', 'EX', ${THROTTLE_SECONDS})
end
local wasC = redis.call('HGET', KEYS[1], 'c')
redis.call('HSET', KEYS[1], 'p', ARGV[1], 'cid', ARGV[3], 't', ARGV[5])
if ARGV[2] == '1' or wasC == '1' then redis.call('HSET', KEYS[1], 'c', '1') else redis.call('HSET', KEYS[1], 'c', '0') end
redis.call('HINCRBY', KEYS[1], 'v', 1)
redis.call('EXPIRE', KEYS[1], ${HASH_TTL_SECONDS})
redis.call('SADD', KEYS[2], ARGV[4])
return 1
`;

/** Confirma el volcado solo si la clase no recibió otro latido mientras tanto. */
const ACK = `
if redis.call('HGET', KEYS[1], 'v') == ARGV[1] then
  redis.call('SREM', KEYS[2], ARGV[2])
  return 1
end
return 0
`;

export class RedisHeartbeatStore implements HeartbeatStore {
  constructor(private readonly redis: Redis) {}

  async record(h: Heartbeat, now: Date): Promise<'recorded' | 'throttled'> {
    const r = await this.redis.eval(
      RECORD,
      3,
      hbKey(h.userId, h.lessonId),
      DIRTY_KEY,
      `progress:rl:${h.userId}:${h.lessonId}`,
      String(h.positionSeconds),
      h.completed ? '1' : '0',
      h.courseId,
      `${h.userId}|${h.lessonId}`,
      String(now.getTime()),
    );
    return r === 1 ? 'recorded' : 'throttled';
  }

  async overlay(userId: string, lessonIds: string[]) {
    const out = new Map<string, { positionSeconds: number; completed: boolean }>();
    if (lessonIds.length === 0) return out;
    const pipe = this.redis.pipeline();
    for (const id of lessonIds) pipe.hmget(hbKey(userId, id), 'p', 'c');
    const res = (await pipe.exec()) ?? [];
    res.forEach(([err, v], i) => {
      const [p, c] = (v as Array<string | null>) ?? [];
      if (!err && p !== null && p !== undefined) {
        out.set(lessonIds[i] as string, { positionSeconds: Number(p), completed: c === '1' });
      }
    });
    return out;
  }

  async claimDirty(limit: number): Promise<DirtyEntry[]> {
    const members = await this.redis.srandmember(DIRTY_KEY, limit);
    if (!members || members.length === 0) return [];
    const pipe = this.redis.pipeline();
    const parsed = members.map((m) => {
      const [userId, lessonId] = m.split('|') as [string, string];
      pipe.hgetall(hbKey(userId, lessonId));
      return { m, userId, lessonId };
    });
    const res = (await pipe.exec()) ?? [];
    const entries: DirtyEntry[] = [];
    const orphans: string[] = [];
    res.forEach(([err, h], i) => {
      const meta = parsed[i] as (typeof parsed)[number];
      const hash = h as Record<string, string> | null;
      if (err || !hash || hash['p'] === undefined || !hash['cid']) {
        orphans.push(meta.m); // la clave caducó o quedó incompleta: ya no hay nada que volcar
        return;
      }
      entries.push({
        member: meta.m,
        userId: meta.userId,
        lessonId: meta.lessonId,
        courseId: hash['cid'],
        positionSeconds: Number(hash['p']),
        completed: hash['c'] === '1',
        version: Number(hash['v'] ?? 0),
        at: new Date(Number(hash['t'] ?? Date.now())),
      });
    });
    if (orphans.length > 0) await this.redis.srem(DIRTY_KEY, ...orphans);
    return entries;
  }

  async ack(entries: DirtyEntry[]): Promise<void> {
    if (entries.length === 0) return;
    const pipe = this.redis.pipeline();
    for (const e of entries) {
      pipe.eval(ACK, 2, hbKey(e.userId, e.lessonId), DIRTY_KEY, String(e.version), e.member);
    }
    await pipe.exec();
  }
}
