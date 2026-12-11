import type {
  CourseVideoRow,
  LessonRef,
  LessonVideoRecord,
  LessonVideoRepository,
  NewUpload,
  ReadyResult,
} from '../../../src/application/ports/lesson-video-repository.js';
import type { MediaProbe, ReadChunk } from '../../../src/application/ports/media-probe.js';
import type {
  PresignedPut,
  UploadedPart,
  VideoStorage,
} from '../../../src/application/ports/video-storage.js';
import type { DomainEvent } from '../../../src/application/ports/event-publisher.js';
import type { ProbeResult } from '../../../src/domain/lesson-video.js';

/** Almacenamiento en memoria: objetos, multipart y lo que se borró. */
export class FakeVideoStorage implements VideoStorage {
  readonly objects = new Map<string, { size: number; contentType: string }>();
  readonly uploads = new Map<string, { key: string; parts: Map<number, string> }>();
  readonly deleted: string[] = [];
  failDeleteFor = new Set<string>();
  private seq = 0;

  presignPut(key: string, contentType: string, expires: number): Promise<PresignedPut> {
    return Promise.resolve({
      url: `https://almacen.test/${key}?X-Amz-Expires=${expires}`,
      headers: { 'Content-Type': contentType },
    });
  }
  createMultipart(key: string): Promise<string> {
    const id = `mp-${++this.seq}`;
    this.uploads.set(id, { key, parts: new Map() });
    return Promise.resolve(id);
  }
  presignPart(key: string, uploadId: string, n: number, expires: number): Promise<string> {
    return Promise.resolve(
      `https://almacen.test/${key}?uploadId=${uploadId}&partNumber=${n}&e=${expires}`,
    );
  }
  /** Simula que el navegador subió una parte. */
  putPart(uploadId: string, n: number) {
    this.uploads.get(uploadId)!.parts.set(n, `"etag-${n}"`);
  }
  listParts(_key: string, uploadId: string): Promise<UploadedPart[]> {
    const u = this.uploads.get(uploadId);
    return Promise.resolve(
      [...(u?.parts ?? new Map<number, string>()).entries()]
        .sort(([a], [b]) => a - b)
        .map(([partNumber, etag]) => ({ partNumber, etag })),
    );
  }
  completeMultipart(key: string, uploadId: string, parts: UploadedPart[]): Promise<boolean> {
    const u = this.uploads.get(uploadId);
    if (!u || parts.some((p) => u.parts.get(p.partNumber) !== p.etag))
      return Promise.resolve(false);
    this.uploads.delete(uploadId);
    this.objects.set(key, { size: this.completedSize ?? 0, contentType: 'video/mp4' });
    return Promise.resolve(true);
  }
  /** Tamaño que tendrá el objeto al completar un multipart. */
  completedSize: number | undefined;
  head(key: string) {
    const o = this.objects.get(key);
    return Promise.resolve(o ? { sizeBytes: o.size, contentType: o.contentType } : null);
  }
  readRange(_key: string, _offset: number, length: number): Promise<Uint8Array> {
    return Promise.resolve(new Uint8Array(length));
  }
  deleteVideo(videoId: string): Promise<void> {
    if (this.failDeleteFor.has(videoId)) return Promise.reject(new Error('S3 no responde'));
    this.deleted.push(videoId);
    for (const k of [...this.objects.keys()])
      if (k.startsWith(`videos/${videoId}/`)) this.objects.delete(k);
    return Promise.resolve();
  }
}

export class FakeProbe implements MediaProbe {
  constructor(public result: ProbeResult | Error) {}
  probe(_size: number, _read: ReadChunk): Promise<ProbeResult> {
    return this.result instanceof Error
      ? Promise.reject(this.result)
      : Promise.resolve(this.result);
  }
}

interface LessonRow {
  lessonId: string;
  courseId: string;
  teacherId: string;
  currentVideoId: string | null;
  durationSeconds: number;
  published: boolean;
  /** Spec 017: curso vivo (sus videos van al borrador). */
  live: boolean;
}

/** Repositorio en memoria con las mismas reglas que el de Prisma (data-model.md §1.2). */
export class InMemoryLessonVideoRepository implements LessonVideoRepository {
  readonly lessons = new Map<string, LessonRow>();
  readonly videos = new Map<string, LessonVideoRecord & { leaseUntil: Date | null }>();
  readonly deletions = new Map<string, number>();
  readonly events: DomainEvent[] = [];
  readonly cacheBumps: string[] = [];
  readonly draftRemovals: Array<{ courseId: string; lessonId: string }> = [];
  /** Reloj de `createdAt` (las pruebas lo atan al FakeClock). */
  now: () => Date = () => new Date();

  addLesson(row: Partial<LessonRow> & { lessonId: string; courseId: string; teacherId: string }) {
    this.lessons.set(row.lessonId, {
      currentVideoId: null,
      durationSeconds: 60,
      published: true,
      live: false,
      ...row,
    });
  }

  private queue(id: string) {
    if (!this.deletions.has(id)) this.deletions.set(id, 0);
  }

  findLesson(courseId: string, lessonId: string): Promise<LessonRef | null> {
    const l = this.lessons.get(lessonId);
    return Promise.resolve(
      l && l.courseId === courseId
        ? {
            lessonId,
            courseId,
            teacherId: l.teacherId,
            currentVideoId: l.currentVideoId,
            courseLive: l.live,
          }
        : null,
    );
  }
  courseOwner(courseId: string): Promise<string | null> {
    const l = [...this.lessons.values()].find((x) => x.courseId === courseId);
    return Promise.resolve(l?.teacherId ?? null);
  }
  createUpload(u: NewUpload): Promise<'created' | 'processing'> {
    const mine = [...this.videos.values()].filter((v) => v.lessonId === u.lessonId);
    if (mine.some((v) => v.status === 'processing')) return Promise.resolve('processing');
    for (const v of mine) {
      if (v.status === 'uploading') {
        v.status = 'cancelled';
        this.queue(v.id);
      }
    }
    this.videos.set(u.id, {
      ...u,
      status: 'uploading',
      durationSeconds: null,
      rejectionReason: null,
      createdAt: this.now(),
      readyAt: null,
      leaseUntil: null,
    });
    return Promise.resolve('created');
  }
  findUpload(lessonId: string, uploadId: string): Promise<LessonVideoRecord | null> {
    const v = this.videos.get(uploadId);
    return Promise.resolve(v && v.lessonId === lessonId ? { ...v } : null);
  }
  leaveUploading(id: string, to: 'processing' | 'cancelled'): Promise<boolean> {
    const v = this.videos.get(id);
    if (!v || v.status !== 'uploading') return Promise.resolve(false);
    v.status = to;
    if (to === 'cancelled') this.queue(id);
    return Promise.resolve(true);
  }
  removeCurrent(lesson: LessonRef, requestId: string, now: Date): Promise<boolean> {
    const l = this.lessons.get(lesson.lessonId);
    if (!l?.currentVideoId) return Promise.resolve(false);
    const videoId = l.currentVideoId;
    l.currentVideoId = null;
    if (this.videos.delete(videoId)) this.queue(videoId);
    this.events.push({
      type: 'lesson.video.removed',
      occurredAt: now.toISOString(),
      requestId,
      payload: { lessonId: l.lessonId, courseId: l.courseId, videoId },
    });
    return Promise.resolve(true);
  }
  removeDraftVideo(courseId: string, lessonId: string): Promise<boolean> {
    this.draftRemovals.push({ courseId, lessonId });
    return Promise.resolve(true);
  }
  listCourse(courseId: string): Promise<CourseVideoRow[]> {
    return Promise.resolve(
      [...this.lessons.values()]
        .filter((l) => l.courseId === courseId)
        .map((l) => {
          const vs = [...this.videos.values()].filter((v) => v.lessonId === l.lessonId);
          const cur = l.currentVideoId ? this.videos.get(l.currentVideoId) : undefined;
          const pending = vs.find((v) => v.status === 'uploading' || v.status === 'processing');
          const rej = vs.filter((v) => v.status === 'rejected').at(-1);
          return {
            lessonId: l.lessonId,
            current: l.currentVideoId
              ? {
                  videoId: l.currentVideoId,
                  durationSeconds: cur?.durationSeconds ?? null,
                  readyAt: cur?.readyAt ?? null,
                }
              : null,
            pending: pending
              ? { uploadId: pending.id, status: pending.status as 'uploading' | 'processing' }
              : null,
            lastRejection: rej ? { reason: rej.rejectionReason!, at: rej.createdAt } : null,
          };
        }),
    );
  }
  claimProcessing(now: Date, leaseMs: number): Promise<LessonVideoRecord | null> {
    const v = [...this.videos.values()].find(
      (x) => x.status === 'processing' && (!x.leaseUntil || x.leaseUntil < now),
    );
    if (!v) return Promise.resolve(null);
    v.leaseUntil = new Date(now.getTime() + leaseMs);
    return Promise.resolve({ ...v });
  }
  markReady(
    id: string,
    durationSeconds: number,
    now: Date,
    requestId: string,
  ): Promise<ReadyResult | null> {
    const v = this.videos.get(id);
    const l = v && this.lessons.get(v.lessonId);
    if (!v || !l || v.status !== 'processing') return Promise.resolve(null);
    v.status = 'ready';
    v.durationSeconds = durationSeconds;
    v.readyAt = now;
    v.leaseUntil = null;
    const replaced = l.currentVideoId;
    l.currentVideoId = id;
    l.durationSeconds = Math.max(1, Math.round(durationSeconds));
    if (replaced && this.videos.delete(replaced)) this.queue(replaced);
    this.events.push({
      type: 'lesson.video.ready',
      occurredAt: now.toISOString(),
      requestId,
      payload: {
        lessonId: l.lessonId,
        courseId: l.courseId,
        videoId: id,
        durationSeconds,
        replacedVideoId: replaced,
      },
    });
    if (l.published) this.cacheBumps.push(l.courseId);
    return Promise.resolve({
      lessonId: l.lessonId,
      courseId: l.courseId,
      replacedVideoId: replaced,
    });
  }
  markRejected(id: string, reason: string): Promise<boolean> {
    const v = this.videos.get(id);
    if (!v || v.status !== 'processing') return Promise.resolve(false);
    v.status = 'rejected';
    v.rejectionReason = reason;
    v.leaseUntil = null;
    this.queue(id);
    return Promise.resolve(true);
  }
  expireDue(now: Date): Promise<number> {
    let n = 0;
    for (const v of this.videos.values()) {
      if (v.status === 'uploading' && v.uploadExpiresAt < now) {
        v.status = 'expired';
        this.queue(v.id);
        n++;
      }
    }
    return Promise.resolve(n);
  }
  takeDeletions(limit: number): Promise<string[]> {
    return Promise.resolve([...this.deletions.keys()].slice(0, limit));
  }
  deletionDone(videoId: string): Promise<void> {
    this.deletions.delete(videoId);
    return Promise.resolve();
  }
  deletionFailed(videoId: string): Promise<void> {
    this.deletions.set(videoId, (this.deletions.get(videoId) ?? 0) + 1);
    return Promise.resolve();
  }
  readonly orphanPurges: Date[] = [];
  purgeOrphanStaged(before: Date): Promise<number> {
    this.orphanPurges.push(before);
    return Promise.resolve(0);
  }
  purgeTerminal(before: Date): Promise<number> {
    let n = 0;
    for (const v of [...this.videos.values()]) {
      if (['rejected', 'cancelled', 'expired'].includes(v.status) && v.createdAt < before) {
        this.videos.delete(v.id);
        n++;
      }
    }
    return Promise.resolve(n);
  }
}
