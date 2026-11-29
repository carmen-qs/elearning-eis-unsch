import type { LessonDirectory } from '../../application/ports/index.js';

/** Clase de un video por la API interna del catálogo (token de servicio). */
export class HttpLessonDirectory implements LessonDirectory {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly timeoutMs = 3_000,
  ) {}
  async byVideo(videoUid: string) {
    if (!/^[A-Za-z0-9]{8,64}$/.test(videoUid)) return null;
    const res = await this.fetchImpl(`${this.baseUrl}/internal/lessons/by-video/${videoUid}`, {
      headers: { Accept: 'application/json', 'X-Internal-Token': this.token },
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`El catálogo respondió ${res.status}`);
    const b = (await res.json()) as { lessonId?: unknown; courseId?: unknown };
    return typeof b.lessonId === 'string' && typeof b.courseId === 'string'
      ? { lessonId: b.lessonId, courseId: b.courseId }
      : null;
  }
}
