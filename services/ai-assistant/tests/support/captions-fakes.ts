import type {
  AudioExtractor,
  AudioPart,
  CaptionsJob,
  CaptionsRepository,
  CaptionsStatusView,
  CaptionsStore,
  Transcriber,
  TranscriptSegment,
  TranscriptionLock,
  TranscriptionQuota,
} from '../../src/application/ports/index.js';

interface Row extends CaptionsJob {
  status: 'pending' | 'running' | 'ready' | 'failed';
  nextAttemptAt: Date;
  leaseUntil: Date | null;
  lastError: string | null;
}

export class MemoryCaptions implements CaptionsRepository {
  rows = new Map<string, Row>();
  async upsertForVideo(i: {
    lessonId: string;
    courseId: string;
    videoId: string;
    durationSeconds: number;
    now: Date;
  }) {
    const r = this.rows.get(i.lessonId);
    if (r?.videoId === i.videoId) return 'unchanged' as const;
    this.rows.set(i.lessonId, {
      lessonId: i.lessonId,
      courseId: i.courseId,
      videoId: i.videoId,
      durationSeconds: i.durationSeconds,
      attempts: 0,
      status: 'pending',
      nextAttemptAt: i.now,
      leaseUntil: null,
      lastError: null,
    });
    return r ? ('reset' as const) : ('created' as const);
  }
  async removeLesson(lessonId: string) {
    const r = this.rows.get(lessonId);
    this.rows.delete(lessonId);
    return r?.videoId ?? null;
  }
  async claimNext(now: Date, leaseMs: number) {
    const due = [...this.rows.values()]
      .filter(
        (r) =>
          (r.status === 'pending' && r.nextAttemptAt <= now) ||
          (r.status === 'running' && r.leaseUntil !== null && r.leaseUntil <= now),
      )
      .sort((a, b) => a.nextAttemptAt.getTime() - b.nextAttemptAt.getTime())[0];
    if (!due) return null;
    due.status = 'running';
    due.leaseUntil = new Date(now.getTime() + leaseMs);
    const { lessonId, courseId, videoId, durationSeconds, attempts } = due;
    return { lessonId, courseId, videoId, durationSeconds, attempts };
  }
  async renewLease(lessonId: string, videoId: string, until: Date) {
    const r = this.rows.get(lessonId);
    if (r?.videoId !== videoId || r.status !== 'running') return false;
    r.leaseUntil = until;
    return true;
  }
  async isCurrent(lessonId: string, videoId: string) {
    const r = this.rows.get(lessonId);
    return r?.videoId === videoId && r.status === 'running';
  }
  async markReady(lessonId: string, videoId: string) {
    const r = this.rows.get(lessonId);
    if (r?.videoId !== videoId) return false;
    Object.assign(r, { status: 'ready', leaseUntil: null, lastError: null });
    return true;
  }
  async reschedule(
    lessonId: string,
    videoId: string,
    s: {
      status: 'pending' | 'failed';
      attempts: number;
      nextAttemptAt: Date;
      lastError: string | null;
    },
  ) {
    const r = this.rows.get(lessonId);
    if (r?.videoId !== videoId) return;
    Object.assign(r, s, { leaseUntil: null });
  }
  async listCourse(courseId: string): Promise<CaptionsStatusView[]> {
    return [...this.rows.values()]
      .filter((r) => r.courseId === courseId)
      .map((r) => ({
        lessonId: r.lessonId,
        status: r.status,
        attempts: r.attempts,
        nextAttemptAt: r.status === 'pending' ? r.nextAttemptAt : null,
        lastError: r.lastError,
      }));
  }
  async retry(courseId: string, lessonId: string, now: Date) {
    const r = this.rows.get(lessonId);
    if (!r || r.courseId !== courseId) return 'not_found' as const;
    if (r.status !== 'failed') return 'not_failed' as const;
    Object.assign(r, { status: 'pending', attempts: 0, nextAttemptAt: now, lastError: null });
    return 'ok' as const;
  }
}

export class MemoryCaptionsStore implements CaptionsStore {
  vtts = new Map<string, string>();
  async put(videoId: string, vtt: string) {
    this.vtts.set(videoId, vtt);
  }
  async remove(videoId: string) {
    // igual que el almacén real: solo ids de 32 hex
    if (!/^[0-9a-f]{32}$/.test(videoId)) throw new Error('Id de video inválido');
    this.vtts.delete(videoId);
  }
  async sourceUrl(videoId: string) {
    return `https://almacen.invalid/videos/${videoId}/video?X-Amz-Signature=secreta`;
  }
}

/** Partes de `partSeconds` con bytes = índice (el transcriptor falso los usa). */
export class FakeExtractor implements AudioExtractor {
  urls: string[] = [];
  async *extract(url: string, partSeconds: number, totalSeconds: number): AsyncIterable<AudioPart> {
    this.urls.push(url);
    for (let i = 0, off = 0; off < totalSeconds; i++, off += partSeconds) {
      yield {
        index: i,
        offsetSeconds: off,
        durationSeconds: Math.min(partSeconds, totalSeconds - off),
        bytes: new Uint8Array([i]),
        mime: 'audio/ogg',
      };
    }
  }
}

export class ScriptedTranscriber implements Transcriber {
  calls = 0;
  /** Se ejecuta antes de responder cada parte (p. ej. para lanzar o reemplazar el video). */
  before: ((part: number) => void | Promise<void>) | undefined;
  async transcribe(audio: Uint8Array): Promise<TranscriptSegment[]> {
    const part = audio[0] ?? 0;
    this.calls++;
    await this.before?.(part);
    return [{ start: 1, end: 3, text: `Parte ${part}: clave primaria` }];
  }
}

export class MemoryQuota implements TranscriptionQuota {
  reserved: Array<{ seconds: number; requests: number }> = [];
  denyUntil: Date | null = null;
  async reserve(i: { seconds: number; requests: number }) {
    if (this.denyUntil) return { ok: false as const, retryAt: this.denyUntil };
    this.reserved.push(i);
    return { ok: true as const };
  }
}

export class MemoryLock implements TranscriptionLock {
  held = false;
  async acquire() {
    if (this.held) return null;
    this.held = true;
    return 'token';
  }
  async renew() {
    return this.held;
  }
  async release() {
    this.held = false;
  }
}
