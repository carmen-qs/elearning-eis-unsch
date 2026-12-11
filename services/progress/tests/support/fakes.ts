import { randomUUID } from 'node:crypto';
import type {
  AccessStore,
  Clock,
  CourseOutline,
  DirtyEntry,
  DomainEvent,
  Heartbeat,
  HeartbeatStore,
  LessonProgressRow,
  OutlineSource,
  ProgressReader,
  Tx,
  UnitOfWork,
} from '../../src/application/ports/index.js';
import { OutlineUnavailableError } from '../../src/application/ports/index.js';

export class FakeClock implements Clock {
  constructor(public current = new Date('2026-12-01T12:00:00Z')) {}
  now() {
    return new Date(this.current);
  }
  advance(ms: number) {
    this.current = new Date(this.current.getTime() + ms);
  }
}
export const silentLogger = { info() {}, warn() {}, error() {} };

export class MemoryOutlines implements OutlineSource {
  map = new Map<string, CourseOutline>();
  down = false;
  add(
    lessons = 4,
    minProgressPct: number | null = 75,
    videoUid: string | null = 'abcdef1234567890',
  ): CourseOutline {
    const courseId = randomUUID();
    const o: CourseOutline = {
      courseId,
      slug: 'curso',
      teacherId: '99999999-9999-4999-8999-999999999999',
      title: 'Curso de prueba',
      teacherName: 'Docente de prueba',
      minProgressPct,
      lessons: Array.from({ length: lessons }, (_, i) => ({
        id: randomUUID(),
        durationSeconds: 600,
        position: i + 1,
        videoUid,
      })),
    };
    this.map.set(courseId, o);
    return o;
  }
  /** Copia vieja que devuelve la caché (sin `fresh`); `fresh` lee la vigente. */
  stale = new Map<string, CourseOutline>();
  /** Spec 017: versión en borrador (`include=draft`). */
  drafts = new Map<string, CourseOutline>();
  freshCalls = 0;
  draftCalls: Array<{ courseId: string; fresh: boolean }> = [];
  async get(courseId: string, opts: { review?: boolean; fresh?: boolean; draft?: boolean } = {}) {
    if (this.down) throw new OutlineUnavailableError();
    if (opts.fresh) this.freshCalls++;
    if (opts.draft) {
      // Igual que el catálogo: el borrador, o lo vigente (cualquier estado) si no hay.
      this.draftCalls.push({ courseId, fresh: opts.fresh === true });
      return this.drafts.get(courseId) ?? this.map.get(courseId) ?? null;
    }
    const o = (opts.fresh ? undefined : this.stale.get(courseId)) ?? this.map.get(courseId) ?? null;
    // Igual que el catálogo: sin `review` solo cursos publicados; con `review`, cualquiera con su estado.
    return o && (opts.review || (o.status ?? 'published') === 'published') ? o : null;
  }
}

export class MemoryAccess implements AccessStore {
  granted = new Set<string>();
  down = false;
  grant(userId: string, courseId: string) {
    this.granted.add(`${userId}:${courseId}`);
  }
  async has(userId: string, courseId: string) {
    if (this.down) throw new Error('caído');
    return this.granted.has(`${userId}:${courseId}`);
  }
}

export class MemoryHeartbeats implements HeartbeatStore {
  hashes = new Map<
    string,
    { p: number; c: boolean; v: number; cid: string; userId: string; lessonId: string }
  >();
  dirty = new Set<string>();
  recorded: Heartbeat[] = [];
  throttle = false;
  down = false;
  async record(h: Heartbeat) {
    if (this.down) throw new Error('caído');
    if (this.throttle && !h.completed) return 'throttled' as const;
    const key = `${h.userId}|${h.lessonId}`;
    const cur = this.hashes.get(key);
    this.hashes.set(key, {
      p: h.positionSeconds,
      c: h.completed || (cur?.c ?? false),
      v: (cur?.v ?? 0) + 1,
      cid: h.courseId,
      userId: h.userId,
      lessonId: h.lessonId,
    });
    this.dirty.add(key);
    this.recorded.push(h);
    return 'recorded' as const;
  }
  async overlay(userId: string, lessonIds: string[]) {
    if (this.down) throw new Error('caído');
    const m = new Map<string, { positionSeconds: number; completed: boolean }>();
    for (const id of lessonIds) {
      const h = this.hashes.get(`${userId}|${id}`);
      if (h) m.set(id, { positionSeconds: h.p, completed: h.c });
    }
    return m;
  }
  async claimDirty(limit: number): Promise<DirtyEntry[]> {
    return [...this.dirty].slice(0, limit).map((member) => {
      const h = this.hashes.get(member)!;
      return {
        member,
        userId: h.userId,
        lessonId: h.lessonId,
        courseId: h.cid,
        positionSeconds: h.p,
        completed: h.c,
        version: h.v,
        at: new Date(),
      };
    });
  }
  async ack(entries: DirtyEntry[]) {
    for (const e of entries)
      if (this.hashes.get(e.member)?.v === e.version) this.dirty.delete(e.member);
  }
}

export class MemoryStore implements UnitOfWork, ProgressReader {
  progress = new Map<string, LessonProgressRow & { userId: string; courseId: string }>();
  completions = new Set<string>();
  events: DomainEvent[] = [];
  appended: DirtyEntry[] = [];
  enrollments = new Map<string, Date | null>();

  async run<T>(fn: (tx: Tx) => Promise<T>) {
    return fn({
      upsertProgress: async (rows) => {
        for (const r of rows) {
          const k = `${r.userId}|${r.lessonId}`;
          const cur = this.progress.get(k);
          this.progress.set(k, {
            userId: r.userId,
            courseId: r.courseId,
            lessonId: r.lessonId,
            positionSeconds: r.positionSeconds,
            completed: (cur?.completed ?? false) || r.completed,
          });
        }
      },
      appendEvents: async (rows) => void this.appended.push(...rows),
      completedCount: async (userId, courseId, lessonIds) =>
        [...this.progress.values()].filter(
          (p) =>
            p.userId === userId &&
            p.courseId === courseId &&
            p.completed &&
            lessonIds.includes(p.lessonId),
        ).length,
      markCourseCompleted: async (userId, courseId) => {
        const k = `${userId}|${courseId}`;
        if (this.completions.has(k)) return false;
        this.completions.add(k);
        return true;
      },
      outbox: { add: async (events) => void this.events.push(...events) },
    });
  }
  async lessonProgress(userId: string, courseId: string) {
    return [...this.progress.values()].filter(
      (p) => p.userId === userId && p.courseId === courseId,
    );
  }
  async enrollmentExpiry(userId: string, courseId: string) {
    const k = `${userId}:${courseId}`;
    return { exists: this.enrollments.has(k), expiresAt: this.enrollments.get(k) ?? null };
  }
}
